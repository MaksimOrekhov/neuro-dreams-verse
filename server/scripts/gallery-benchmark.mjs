import { fixture } from '../test/media-fixture.mjs'
import { synthetic } from '../test/synthetic.mjs'
import { publicRoot } from './catalog/source.mts'
import { live } from '../../app/src/content/live.ts'
import { mkdtemp, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
const fromApp = createRequire(new URL('../../app/package.json', import.meta.url))
const { chromium } = fromApp('@playwright/test')
const { createServer } = await import(pathToFileURL(fromApp.resolve('vite')))
const browser = await chromium.launch()
async function measure(page) {
  await page.locator('.deck h1').waitFor()
  return page.evaluate(async () => {
    const image = globalThis.document.querySelector('.deck [data-current=true] img')
    await image.decode()
    await new Promise((resolve) => globalThis.requestAnimationFrame(resolve))
    const first = performance.now()
    const mark = performance.getEntriesByName('gallery-mounted')[0]
    const entries = performance.getEntriesByType('resource')
    const catalog = entries.filter((e) => e.name.endsWith('/api/v1/catalog'))
    return {
      mount: mark.startTime,
      first,
      fetch: catalog[0]?.duration ?? 0,
      checks:
        (performance.getEntriesByName('catalog-validation').at(-1)?.detail ?? 0) +
        performance.getEntriesByName('manifest').at(-1).duration,
      build: mark.detail.catalog - performance.getEntriesByName('manifest').at(-1).duration,
      volumes: mark.detail.volumes,
      routes: mark.detail.routes,
      requests: entries.length + 1,
      api: catalog.length,
      bytes: [...entries, ...performance.getEntriesByType('navigation')].reduce(
        (n, e) => n + e.transferSize,
        0,
      ),
      js: entries
        .filter((e) => e.initiatorType === 'script')
        .reduce((n, e) => n + e.decodedBodySize, 0),
      heap: performance.memory.usedJSHeapSize / 1048576,
    }
  })
}
async function bench(data, mode) {
  process.env.VITE_CATALOG_MODE = mode
  const fake = data !== live
  const vite = await createServer({
    root: resolve('../app'),
    server: { host: '127.0.0.1', port: 0, open: false },
    plugins: [
      {
        name: 'benchmark-fixture',
        enforce: 'pre',
        transform(code, id) {
          if (id.endsWith('/src/catalog.ts'))
            return code.replace(
              'validateManifest(data, mode)',
              "performance.mark('start-check'); validateManifest(data, mode); performance.measure('manifest','start-check')",
            )
          if (fake && mode === 'static' && id.endsWith('/src/content/live.ts'))
            return 'export const live=' + JSON.stringify(data)
        },
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            if (/^\/synthetic-\d+.webp$/.test(req.url))
              req.url = live.works.at(-1).variants.thumb.url.slice(1)
            next()
          })
        },
      },
    ],
  })
  try {
    await vite.listen()
    const url = vite.resolvedUrls.local[0]
    const samples = []
    for (let i = 0; i < 4; i++) {
      const page = await browser.newPage({ reducedMotion: 'reduce' })
      page.setDefaultTimeout(15000)
      try {
        await page.goto(url)
        const sample = await measure(page)
        assert.equal(sample.api, Number(mode === 'api'))
        await page.reload()
        sample.warm = (await measure(page)).first
        if (mode === 'api') {
          for (const fallback of [false, true]) {
            await page.route('**/api/v1/catalog', (r) => r.fulfill({ status: 503 }))
            if (fallback) await page.route('**/media/v1/**', (r) => r.fulfill({ status: 503 }))
            await page.reload()
            const retry = page.locator('.catalog-note button')
            await retry.waitFor()
            await page.unrouteAll()
            const t = await page.evaluate(() => performance.now())
            await retry.click()
            await page.locator('.catalog-note').waitFor({ state: 'detached' })
            sample[fallback ? 'fallback' : 'recovery'] =
              (await page.evaluate(() => performance.now())) - t
          }
        }
        if (i) samples.push(sample)
      } finally {
        await page.close()
      }
    }
    console.log(
      JSON.stringify({
        n: data.works.length,
        mode,
        ...Object.fromEntries(
          Object.keys(samples[0]).map((k) => [
            k,
            +samples
              .map((s) => s[k])
              .sort((a, b) => a - b)[1]
              .toFixed(2),
          ]),
        ),
      }),
    )
  } finally {
    await vite.close()
  }
}
try {
  for (const n of [live.works.length, 20, 200, 1000]) {
    const root =
      n === live.works.length ? publicRoot : await mkdtemp(resolve('node_modules/synth-'))
    try {
      const data = root === publicRoot ? live : await synthetic(n, root)
      await fixture(
        async ({ sync, start }) => {
          assert.ok((await sync({ apply: true })).ready)
          process.env.NDV_DEV_API = await start()
          await bench(data, 'static')
          await bench(data, 'api')
        },
        data,
        root,
      )
    } finally {
      if (root !== publicRoot) await rm(root, { recursive: true, force: true, maxRetries: 4 })
    }
  }
} finally {
  await browser.close()
}
