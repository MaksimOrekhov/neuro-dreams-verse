import { buildCatalog } from '../src/catalog.ts'
import { buildVolumes } from '../src/collections.ts'
import { publicCatalog } from '../src/content/publicCatalog.ts'
import { verifyRoutes } from './readback.mjs'
import { chromium } from '@playwright/test'
import { resolve, join } from 'node:path'
import { mkdtemp, rm, writeFile, readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { previewFiles, serve } from './studio-preview.mjs'
import { cases, request, zip } from '../tests/studio/fixtures.mjs'
import { assign } from './identity.mjs'
import { review } from './release.mjs'
import entries from '../src/content/published.json' with { type: 'json' }
import sharp from 'sharp'
import { initialFrame } from '../src/fit.ts'
import { ratios } from '../src/mediaLimits.ts'

const root = resolve('.')
const folder = await mkdtemp(join(tmpdir(), 'ndv-proof-'))
const browser = await chromium.launch({ executablePath: process.env.LOCAL_CHROMIUM })
const page = await browser.newPage({ reducedMotion: 'reduce' })
page.setDefaultTimeout(9000)
page.on('pageerror', (e) => console.error(e.message))
const sessions = []
async function start(files, slug) {
  const session = await serve(files, slug)
  sessions.push(session)
  return session.info
}
async function checkPlacement(url, candidate) {
  const catalog = buildCatalog(publicCatalog([...entries, candidate]))
  const volume = buildVolumes(catalog).find((v) => v.id === candidate.release.id)
  const matches = async (selector, works) => {
    const tiles = page.locator(selector + ' .tile')
    await tiles.first().waitFor()
    const actual = await tiles.evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute('aria-label')),
    )
    assert.deepEqual(
      actual,
      works.map((w) => w.theme + ' ' + w.title),
    )
  }
  await page.goto(url + '#/home')
  await matches('.home .releases', catalog.latest)
  assert.equal(catalog.featured[0].id, candidate.release.cover)
  await page.locator('.theme-link[href="#/collections/' + candidate.release.slug + '"]').waitFor()
  await page.goto(url + '#/collections')
  const links = page.locator('.volumes a[href^="#/collections/"]')
  await links.first().waitFor()
  assert.deepEqual(
    await links.evaluateAll((nodes) => nodes.map((a) => a.getAttribute('href'))),
    catalog.releases.map((r) => '#/collections/' + r.slug),
  )
  await page.goto(url + '#/collections/' + volume.slug)
  await matches('.related', volume.related)
  await matches('article.catalog', volume.works)
}
async function shot(url) {
  await page.goto(url)
  await page.locator('article.catalog .tile').first().waitFor()
  await page.evaluate(async () => {
    await document.fonts.ready
    await Promise.all(
      [...document.images].map((img) => {
        img.loading = 'eager'
        return img.decode()
      }),
    )
  })
  return page.screenshot({ animations: 'disabled' })
}
try {
  const dist = new Map()
  for (const path of await readdir('dist', { recursive: true, withFileTypes: true })) {
    if (!path.isFile()) continue
    const file = join(path.parentPath, path.name)
    dist.set(file.replaceAll('\\', '/').split('dist/').at(-1), await readFile(file))
  }
  const entry = entries.at(-1)
  const live = await start(dist, entry.release.slug)
  await verifyRoutes(browser, live.url)
  const preview = await start(
    await previewFiles({ root, entries, result: { entry, stage: resolve('public') } }),
    entry.release.slug,
  )
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    const actual = await shot(preview.release)
    const expected = await shot(live.release)
    if (!actual.equals(expected)) throw Error('Release preview drift at ' + width)
  }
  for (const [count, large] of [
    [1, true],
    [4, false],
  ]) {
    const q = request(cases[count === 1 ? 0 : 1])
    q.draft.title = count === 1 ? 'Sky' : 'A Garden of Birds in the Long Golden Summer'
    const work = await mkdtemp(join(folder, 'draft-'))
    const { plan } = await assign(work, q.draft, entries, [])
    await writeFile(join(work, 'selection.json'), JSON.stringify(plan))
    const source = join(work, 'selected.zip')
    await writeFile(source, await zip(count, undefined, large))
    const result = await review(work, source)
    const info = await start(await previewFiles({ root, entries, result }), plan.slug)
    await verifyRoutes(browser, info.url, [result.entry])
    await checkPlacement(info.url, result.entry)
    const w = result.entry.works[0]
    if (large)
      assert.deepEqual([w.variants.download.width, w.variants.download.height], [1440, 2560])
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 844 })
      await shot(info.release)
      assert.equal(await page.locator('h1').innerText(), plan.title)
      assert.equal(await page.locator('article.catalog .tile').count(), count)
      await page.locator('article.catalog .tile').first().click()
      await page.locator('dialog .primary:enabled').waitFor()
      const dimensions = await page.locator('dialog .primary small').innerText()
      const frame = initialFrame(w.variants.download, 9 / 19.5, w.portrait)
      assert.equal(dimensions, frame.width + ' × ' + frame.height)
      for (const mode of ['Clean', 'Lock', 'Home']) {
        const button = page
          .getByRole('button', { name: mode, exact: true })
          .and(page.locator('.choices button'))
        await button.click()
        assert.equal(await button.getAttribute('aria-pressed'), 'true')
      }
      for (const tall of ratios) {
        await page
          .locator('.ratios')
          .getByText('9:' + tall, { exact: true })
          .click()
        const {
          x,
          y,
          width: cropWidth,
          height,
        } = initialFrame(w.variants.download, 9 / tall, w.portrait)
        assert.equal(
          await page.locator('dialog .primary small').innerText(),
          cropWidth + ' × ' + height,
        )
        const path = w.variants.download.url
        const crop = (input) =>
          sharp(input).extract({ left: x, top: y, width: cropWidth, height }).raw().toBuffer()
        const response = await fetch(new URL(path, info.url))
        assert.ok(
          (await crop(Buffer.from(await response.arrayBuffer()))).equals(
            await crop(await readFile(join(result.stage, path))),
          ),
        )
      }
    }
  }
  console.log('Private preview parity passed at 320, 390 and 1440')
} finally {
  for (const session of sessions) session.close()
  await browser.close()
  await rm(folder, { recursive: true, force: true, maxRetries: 4 })
}
