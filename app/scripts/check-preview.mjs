import { buildCatalog } from '../src/catalog.ts'
import { buildVolumes } from '../src/collections.ts'
import { publicCatalog } from '../src/content/publicCatalog.ts'
import { expandCollections, expandGrid, verifyRoutes } from './readback.mjs'
import { chromium, expect } from '@playwright/test'
import { resolve, join, relative } from 'node:path'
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
    const tiles = await expandGrid(page, selector, works.length)
    const actual = await tiles.evaluateAll((nodes) =>
      nodes.map((node) => [
        Number(node.dataset.work),
        node.querySelector('.target')?.textContent.trim(),
        node.dataset.preview,
      ]),
    )
    assert.deepEqual(
      actual,
      works.map((w) => [w.id, w.title, w.src]),
    )
  }
  await page.goto(url + '#/home')
  await matches(
    '.further > section:first-child',
    candidate.release.members.slice(0, 4).map((id) => catalog.byId.get(id)),
  )
  assert.equal(catalog.featured[0].id, candidate.release.cover)
  await page.locator('[data-card="' + candidate.release.cover + '"][data-current=true]').waitFor()
  await page.locator('.exhibit a[href="#/collections/' + candidate.release.slug + '"]').waitFor()
  await page.goto(url + '#/collections')
  const links = await expandCollections(page, catalog.releases.length)
  assert.deepEqual(
    await links.evaluateAll((nodes) => nodes.map((a) => a.getAttribute('href'))),
    [...catalog.releases]
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || b.number - a.number)
      .map((r) => '#/collections/' + r.slug),
  )
  await page.goto(url + '#/collections/' + volume.slug)
  await expect(page.locator('.collection .intro h1')).toHaveText(volume.name)
  await matches('.collection .within', volume.works)
  await matches('.collection .related', volume.related)
}
async function shot(url) {
  await page.goto(url)
  await page.locator('.collection .within > .grid > article[data-work]').first().waitFor()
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
  const directory = resolve(process.env.NDV_PREVIEW_DIST || 'dist')
  for (const path of await readdir(directory, { recursive: true, withFileTypes: true })) {
    if (!path.isFile()) continue
    const file = join(path.parentPath, path.name)
    dist.set(relative(directory, file).replaceAll('\\', '/'), await readFile(file))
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
    [10, false],
  ]) {
    const q = request(cases.find((c) => c.scenes.length === count && c.expected))
    // Ensure this fixture is a new arrival even when real history grows.
    const latest = Math.max(...entries.map((e) => Date.parse(e.release.publishedAt)))
    q.draft.publishedAt = new Date(latest + 86400000).toISOString().slice(0, 10)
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
      await expect(page.locator('.collection .intro h1')).toHaveText(plan.title)
      assert.equal(
        await page.locator('.collection .within > .grid > article[data-work]').count(),
        count,
      )
      await page
        .locator('.collection .within > .grid > article[data-work] [id^="preview-"]')
        .first()
        .click()
      await page.locator('.editor [data-act=jpg]:enabled').waitFor()
      const dimensions = await page.locator('.editor [data-jpg-size]').innerText()
      const frame = initialFrame(w.variants.download, 9 / 19.5, w.portrait)
      assert.equal(dimensions, frame.width + ' × ' + frame.height)
      for (const mode of ['Clean', 'Lock', 'Home']) {
        const button = page
          .getByRole('button', { name: mode, exact: true })
          .and(page.locator('.modes button'))
        await button.click()
        assert.equal(await button.getAttribute('aria-pressed'), 'true')
      }
      for (const tall of ratios) {
        await page.locator('[data-act=device]').click()
        await page.locator('[data-act=device-ratios]').click()
        await page.locator('[role=option][data-value="ratio-' + tall + '"]').click()
        await page.locator('.editor[data-device="ratio-' + tall + '"]').waitFor()
        const {
          x,
          y,
          width: cropWidth,
          height,
        } = initialFrame(w.variants.download, 9 / tall, w.portrait)
        assert.equal(
          await page.locator('.editor [data-jpg-size]').innerText(),
          cropWidth + ' × ' + height,
        )
        const displayed = await page.locator('.phone img.current').evaluate((img, source) => {
          const frame = img.closest('.phone').getBoundingClientRect()
          const image = img.getBoundingClientRect()
          return [
            ((frame.x - image.x) * source.width) / image.width,
            ((frame.y - image.y) * source.height) / image.height,
            (frame.width * source.width) / image.width,
            (frame.height * source.height) / image.height,
          ].map((v) => Math.round(v) || 0)
        }, w.variants.download)
        assert.deepEqual(displayed, [x, y, cropWidth, height])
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
      await page.locator('[data-act=device]').click()
      await page.locator('[data-act=reset-device]').click()
      await page.locator('.editor[data-device=auto]').waitFor()
    }
  }
  console.log('Private preview parity passed at 320, 390 and 1440')
} finally {
  for (const session of sessions) session.close()
  await browser.close()
  await rm(folder, { recursive: true, force: true, maxRetries: 4 })
}
