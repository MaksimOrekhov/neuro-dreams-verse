import { fixture } from '../test/media-fixture.mjs'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { live } from '../../app/src/content/live.ts'
import assert from 'node:assert/strict'
const fromApp = createRequire(new URL('../../app/package.json', import.meta.url))
const { chromium } = fromApp('@playwright/test')
const { createServer } = await import(pathToFileURL(fromApp.resolve('vite')))
await fixture(async ({ sync, start, stop, media, file }) => {
  const result = await sync({ apply: true })
  const holly = live.works.find((w) => w.id === 10001)
  const variants = structuredClone(holly.variants)
  for (const [role, v] of Object.entries(variants)) v.url = (await file(holly.id, role)).url
  console.log(result, variants.download.url)
  process.env.NDV_DEV_API = await start()
  const vite = await createServer({
    root: resolve('../app'),
    optimizeDeps: { entries: [] },
    server: { host: '127.0.0.1', port: 0, open: false },
  })
  try {
    await vite.listen()
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage()
      await page.route('**/media-check.html', (route) =>
        route.fulfill({ contentType: 'text/html', body: '<body></body>' }),
      )
      await page.goto(vite.resolvedUrls.local[0] + 'media-check.html')
      await page.unrouteAll()
      const api = await page.evaluate(async () => {
        const url = '/api/v1/catalog'
        const res = await fetch(url)
        const { catalog, revision } = await res.json()
        const headers = { 'If-None-Match': res.headers.get('etag') }
        const cached = await fetch(url, { headers, cache: 'no-store' })
        const work = await (await fetch('/api/v1/works/holly-archer')).json()
        const release = await (await fetch('/api/v1/releases/winter-watch')).json()
        if (
          work.revision !== revision ||
          release.revision !== revision ||
          !release.release.members.includes(work.work.id)
        )
          throw Error('Mixed editions')
        return { catalog, files: work.work.variants, status: cached.status }
      })
      assert.equal(api.status, 304)
      assert.deepEqual(api.files, variants)
      const report = await page.evaluate(async ({ files, catalog }) => {
        const { loadVariant, exportJpeg, decode } = await import('/src/export.ts')
        const { ratios } = await import('/src/mediaLimits.ts')
        const { frame } = await import('/src/fit.ts')
        let loaded = 0
        for (const work of catalog.works)
          for (const variant of Object.values(work.variants)) {
            if (
              new URL(variant.url, globalThis.location.href).origin !== globalThis.location.origin
            )
              throw Error('Origin')
            await loadVariant(variant)
            loaded++
          }
        const sizes = []
        for (const file of Object.values(files)) {
          const img = await loadVariant(file)
          globalThis.document.body.replaceChildren(img)
          sizes.push([img.naturalWidth, img.naturalHeight])
        }
        const output = []
        for (const ratio of ratios) {
          const crop = frame(files.download, 9 / ratio)
          const blob = await exportJpeg(files.download, crop, new AbortController().signal)
          const image = await decode(blob)
          if (
            blob.type !== 'image/jpeg' ||
            image.naturalWidth !== crop.width ||
            image.naturalHeight !== crop.height
          )
            throw Error('JPEG size')
          output.push([ratio, crop.width, crop.height, blob.size])
        }
        const missing = await loadVariant({ ...files.thumb, url: '/media/v1/missing' }).then(
          () => false,
          () => true,
        )
        await loadVariant(files.download)
        const transfers = performance
          .getEntriesByName(globalThis.location.origin + files.download.url)
          .map((e) => e.transferSize)
        return { loaded, sizes, output, missing, transfers }
      }, api)
      console.log(report)
      assert.equal(report.loaded, live.works.length * 3)
      const port = Number(new URL(process.env.NDV_DEV_API).port)
      await stop()
      const available = () =>
        page.evaluate(() =>
          fetch('/api/v1/catalog', { cache: 'no-store' }).then(
            (r) => r.ok,
            () => false,
          ),
        )
      assert.equal(await available(), false)
      await start(media, port)
      assert.ok(await available())
      assert.ok(report.missing && report.transfers.includes(0) && report.transfers[0] > 0)
      assert.equal(report.output.length, 4)
    } finally {
      await browser.close()
    }
  } finally {
    await vite.close()
  }
})
