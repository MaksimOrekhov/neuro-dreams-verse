/* global document,window,requestAnimationFrame,getComputedStyle,reviewExport */
import { readFile, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { fromApp } from '../account-stack.mjs'
import { preview } from './review.mjs'
import { describe } from '../../../app/scripts/studio.mjs'
import { live } from '../../../app/src/content/live.ts'
import { reviewId } from './candidate.mjs'
const { chromium, firefox, webkit, expect } = fromApp('@playwright/test')
const { AxeBuilder } = fromApp('@axe-core/playwright')
const sizes = [
  [320, 568],
  [360, 800],
  [390, 844],
  [430, 932],
  [768, 1024],
  [1024, 768],
  [1440, 900],
  [1920, 1080],
]
const evidence = process.env.NDV_EVIDENCE
const long = 'InterdimensionalityDreams'
// Render local copies of existing gallery art only. No database or publication API.
const sample = [10001, 0, 2, 5].map((id) => live.works.find((w) => w.id === id))
const objects = new Map()
for (const w of sample)
  for (const f of Object.values(w.variants))
    objects.set(f.url, await readFile(resolve('../app/public', f.url)))
async function fixture(count, stress = false, cover = 0) {
  const works = Array.from({ length: count }, (_, i) => ({
    ...structuredClone(sample[i % 4]),
    id: i,
  }))
  const release = {
    ...live.releases.find((r) => r.id === 'winter-watch'),
    cover,
    members: works.map((w) => w.id),
  }
  if (stress) {
    release.title = works[0].title = long
    if (count !== 4) {
      release.description = long.repeat(8)
      works[0].alt = long.repeat(6)
      works[0].tags = [long.repeat(3)]
      // A lower focal point on the same file yields size-only and clear frames.
      if (count > 1) works[1] = { ...works[0], id: 1, portrait: '50% 60%' }
    }
  }
  const assets = works.flatMap((w) =>
    Object.values(w.variants).map(({ url, bytes }) => ({
      url,
      bytes,
      sha256: createHash('sha256').update(objects.get(url)).digest('hex'),
    })),
  )
  const report = { entry: { release, works }, assets, frames: works.map(describe) }
  return { report, view: await preview(report, objects) }
}
async function settle(p) {
  await p.evaluate(async () => {
    await document.fonts.ready
    await Promise.all([...document.images].map((img) => img.decode()))
    await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))
  })
}
async function layout(p, width) {
  const result = await p.evaluate(() => {
    const root = document.documentElement
    const over = [
      ...document.querySelectorAll(
        'h1,h2,.hero,.work,figure,.tiles a,pre,.warnings span,table,.tags,dialog[open]',
      ),
    ]
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.tagName + '.' + el.className)
    const captions = [...document.querySelectorAll('#work-0 figcaption')].map((el) =>
      Math.round(el.getBoundingClientRect().top),
    )
    const short = [...document.querySelectorAll('button,a,summary')]
      .filter((el) => el.offsetWidth && el.offsetHeight < 44)
      .map((el) => el.tagName)
    return { over, short, wide: root.scrollWidth > root.clientWidth, rows: new Set(captions).size }
  })
  assert.deepEqual(result, { over: [], short: [], wide: false, rows: width < 700 ? 2 : 1 })
}
async function audit(p) {
  const { violations } = await new AxeBuilder({ page: p }).analyze()
  assert.deepEqual(
    violations.map((v) => [v.id, v.nodes.slice(0, 3).map((n) => n.target)]),
    [],
  )
}
async function proof(p, report) {
  const { build } = await import(pathToFileURL(fromApp.resolve('vite')))
  const [{ output }] = await build({
    configFile: false,
    envFile: false,
    logLevel: 'silent',
    build: {
      write: false,
      lib: { entry: resolve('../app/src/export.ts'), name: 'reviewExport', formats: ['iife'] },
    },
  })
  // Inject the actual gallery JPEG encoder in the test context only.
  await p.evaluate(output[0].code + ';window.reviewExport=reviewExport')
  const results = await p.evaluate(async (crops) => {
    const results = []
    for (const [i, c] of crops.entries()) {
      const el = document.querySelectorAll('#work-0 .device')[i]
      const canvas = el.querySelector('canvas')
      const jpg = await reviewExport.renderJpeg(el.querySelector('img'), c)
      const image = await reviewExport.decode(jpg)
      const ref = document.createElement('canvas')
      ref.width = canvas.width
      ref.height = canvas.height
      const ctx = ref.getContext('2d')
      ctx.drawImage(image, 0, 0, ref.width, ref.height)
      const pixels = (x) => x.getImageData(0, 0, ref.width, ref.height).data
      const a = pixels(ctx),
        b = pixels(canvas.getContext('2d'))
      results.push([
        image.naturalWidth === c.width && image.naturalHeight === c.height,
        a.reduce((n, x, i) => n + Math.abs(x - b[i]), 0) / a.length,
      ])
    }
    return results
  }, report.frames[0].crops)
  for (const [matches, error] of results) assert.ok(matches && error < 8, JSON.stringify(results))
  console.log(
    'JPEG mean absolute error',
    results.map((r) => r[1].toFixed(2)),
  )
}
async function check(engine) {
  const browser = await engine.launch()
  const context = await browser.newContext({ reducedMotion: 'reduce' })
  const p = await context.newPage()
  p.setDefaultTimeout(10000)
  let view
  const requests = []
  p.on('request', (req) => {
    if (
      req.method() !== 'GET' ||
      (!req.url().startsWith(view.info.url) &&
        !req.url().startsWith('blob:' + new URL(view.info.url).origin + '/'))
    )
      requests.push([
        req.method(),
        new URL(req.url()).protocol,
        req.resourceType(),
        new URL(req.url()).host === new URL(view.info.url).host,
      ])
  })
  const shot = async (name, width) => {
    if (!evidence || engine !== chromium || ![320, 390, 768, 1440].includes(width)) return
    const path = resolve(evidence, name + '-' + width + '.png')
    await mkdir(resolve(path, '..'), { recursive: true })
    await settle(p)
    await p.screenshot({ path, animations: 'disabled' })
  }
  const top = (locator) => locator.evaluate((el) => el.scrollIntoView({ behavior: 'instant' }))
  async function open(count, stress, cover) {
    view?.close()
    const data = await fixture(count, stress, cover)
    view = data.view
    await p.goto(view.info.url)
    await p.locator('.work').first().waitFor()
    await settle(p)
    return data.report
  }
  try {
    const report = await open(4, false)
    const digest = reviewId(report)
    const card = p.locator('#work-0')
    for (const [width, height] of sizes) {
      await p.setViewportSize({ width, height })
      await p.evaluate(() => window.scrollTo(0, 0))
      await settle(p)
      await layout(p, width)
      assert.equal(
        await p.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior),
        'auto',
      )
      await shot('real-artwork/hero', width)
      if (width !== 320) await shot('after/hero', width)
      if (width === 320 || width === 390 || width === 1440) await audit(p)
      if (width === 390) await proof(p, report)
      const jump = p.locator('.tiles a').nth(1)
      await jump.focus()
      await p.keyboard.press('Enter')
      await expect(jump).toHaveAttribute('aria-current', 'location')
      await top(p.locator('#work-1 .phones'))
      await shot('real-artwork/moonveil', width)
      await top(p.locator('#work-2 .phones'))
      await shot('real-artwork/verdant', width)
      await top(p.locator('#work-3 .phones'))
      await shot('real-artwork/frostfall', width)
      await p.locator('#work-3 a').first().click()
      await expect(p.locator('nav')).toBeInViewport()
      await top(card.locator('.phones'))
      await shot('real-artwork/crops', width)
      if (width !== 320) await shot('after/crops', width)
      await card.getByRole('button', { name: 'Clean' }).click()
      await expect(card.locator('.screen')).toHaveCount(0)
      await top(card.locator('.phones'))
      await shot('real-artwork/clean', width)
      await card.getByRole('button', { name: 'Lock', exact: true }).click()
      await expect(card.locator('.screen')).toHaveCount(4)
      const trigger = card.locator('figure button').first()
      await top(trigger)
      await trigger.focus()
      const y = await p.evaluate(() => window.scrollY)
      await p.keyboard.press('Enter')
      const modal = p.getByRole('dialog')
      await expect(modal).toBeVisible()
      await expect(trigger).not.toBeFocused()
      await settle(p)
      await layout(p, width)
      await shot('real-artwork/zoom', width)
      if (width === 390) await audit(p)
      await p.keyboard.press('Escape')
      await expect(trigger).toBeFocused()
      assert.ok(Math.abs((await p.evaluate(() => window.scrollY)) - y) < 2)
      assert.notEqual(await trigger.evaluate((el) => getComputedStyle(el).outlineStyle), 'none')
      await top(card.locator('.assets'))
      await shot('real-artwork/details', width)
      await top(p.locator('#summary'))
      await shot('real-artwork/summary', width)
      await p.locator('#summary a').first().click()
      await expect(card).toBeInViewport()
      await expect(p.locator('dd').nth(1)).toHaveText('16')
      console.log(engine.name(), width, 'passed')
    }
    assert.equal(reviewId(report), digest)
    for (const count of [1, 4, 10, 32]) {
      const data = await open(count, true)
      await expect(p.locator('.tiles a')).toHaveCount(count)
      await expect(p.locator('h1')).toHaveText(long)
      await card.locator('summary').click()
      for (const [width, height] of sizes) {
        await p.setViewportSize({ width, height })
        await settle(p)
        await layout(p, width)
        if (count === 4 && width === 320) {
          await p.evaluate(() => window.scrollTo(0, 0))
          await shot('after/hero', width)
          await top(card.locator('.phones'))
          await shot('after/crops', width)
        }
        if (count === 10) {
          const combos = new Set()
          for (const [i, crop] of data.frames
            .slice(0, 2)
            .flatMap((f) => f.crops)
            .entries()) {
            const badges = p.locator('figure .warnings').nth(i).locator('span')
            const expected = [
              ...(crop.clockRisk ? ['Clock overlap risk'] : []),
              ...(crop.undersized ? ['Below 1080\u00a0px'] : []),
            ]
            combos.add(expected.join())
            assert.deepEqual(await badges.allTextContents(), expected)
            assert.ok(
              await badges.evaluateAll((nodes) => nodes.every((el) => el.offsetHeight < 28)),
            )
          }
          assert.equal(combos.size, 4)
          await top(p.locator('#work-1 .phones'))
          await shot('regression/size-only', width)
          await top(card.locator('details'))
          await shot('regression/metadata', width)
        }
      }
    }
    await open(4, false, 1)
    for (const [width, height] of sizes) {
      await p.setViewportSize({ width, height })
      await settle(p)
      await layout(p, width)
      await shot('real-artwork/light', width)
    }
    assert.deepEqual(requests, [])
  } finally {
    view?.close()
    await browser.close()
  }
}
for (const engine of [chromium, firefox, webkit]) {
  try {
    await check(engine)
  } catch (e) {
    console.error(
      engine.name(),
      String(e.stack).replace(/http:\/\/127\.0\.0\.1:\d+\/[^\s]+/g, '[private]'),
    )
    process.exitCode = 1
    break
  }
}
