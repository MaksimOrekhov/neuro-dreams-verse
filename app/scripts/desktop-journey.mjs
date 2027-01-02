import { preview } from 'vite'
import { chromium, firefox, webkit, expect } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { live } from '../src/content/live.ts'

const sizes = [
  [320, 568],
  [390, 844],
  [430, 932],
  [740, 820],
  [741, 820],
  [768, 1024],
  [1366, 768],
  [1440, 900],
  [1920, 1080],
  [2560, 1440],
]
const button = (parent, name) => parent.getByRole('button', { name, exact: true })
const mobile = live.works.findLast((w) => w.variants.download.height > w.variants.download.width)
const visible = (p) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')

async function dimensions(page, selector) {
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height })
    await expect(page.locator('.dock a')).toHaveCount(width > 740 ? 5 : 4)
    await expect(page.locator(selector)).toBeVisible()
    await expect.poll(() => visible(page)).toBe(true)
    if (selector === '.cinema') {
      await expect
        .poll(() =>
          page
            .locator('.landscapes')
            .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length),
        )
        .toBe(width <= 740 ? 1 : width <= 1000 ? 2 : width < 1800 ? 3 : 4)
    }
    if (selector === '.mixed')
      await expect(page.locator(selector)).toHaveAttribute(
        'data-layout',
        width <= 740 ? 'masonry' : 'justified',
      )
  }
}

async function positions(page) {
  return page.evaluate(async () => {
    await document.fonts.ready
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return Array.from(
      document.querySelectorAll('.transport button, .command button, .tile'),
      (el) => {
        const { x, y, width, height } = el.getBoundingClientRect()
        return {
          name: el.id || el.getAttribute('aria-label') || el.textContent.trim(),
          box: [x, y + scrollY, width, height],
        }
      },
    )
  })
}

async function accessibility(page) {
  const result = await new AxeBuilder({ page }).analyze()
  assert.deepEqual(
    result.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    [],
  )
}

async function download(page, view, file, retry) {
  const [exported] = await Promise.all([
    page.waitForEvent('download'),
    button(view, retry ? 'Retry' : 'Download').click(),
  ])
  const bytes = await readFile(await exported.path())
  assert.equal(bytes.length, file.bytes)
  assert.equal(hash(bytes), file.sha256)
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [file.width, file.height])
  await exported.delete()
}

async function home(page, base) {
  await page.goto(base)
  await expect(page.locator('.on-home .deck #feature-title')).toBeVisible()
  const hero = page.locator('.deck [data-current=true]')
  const id = Number(await hero.getAttribute('data-card'))
  assert.ok(live.works.some((w) => w.id === id))
  const box = await hero.boundingBox()
  assert.ok(box.height > box.width)
}

async function rollback(page, base, disabled, requests, works) {
  const key = 'ndv.preferences.desktop.works.guest'
  const previous = await page.evaluate((k) => localStorage.getItem(k), key)
  assert.ok(previous)
  const before = requests.length
  await home(page, disabled)
  await expect(page.locator('.dock a')).toHaveCount(4)
  await page.goto(disabled + '#/desktop?view=' + works[0].slug)
  await expect(page.getByText('Desktop wallpapers are unavailable')).toBeVisible()
  await page.goto(disabled + '#/favorites')
  await expect(page.locator('.formats')).toHaveCount(0)
  await page.locator('.grid [data-save="' + mobile.id + '"]').click()
  await expect(page.locator('.empty')).toBeVisible()
  assert.equal(await page.evaluate((k) => localStorage.getItem(k), key), previous)
  assert.equal(requests.length, before)
  await page.goto(base + '#/saved')
  await expect(page.locator('.formats span')).toHaveText(['2', '0', '2'])
  assert.deepEqual(
    await page.locator('.saved-wide a').evaluateAll((nodes) => nodes.map((a) => a.id)),
    works.map((w) => 'saved-wide-' + w.slug).reverse(),
  )
}

// Only the first requested download fails artificially. The catalogs, retries
// and every successful response come from the actual static or API projection.
export async function desktopJourney(browser, base, snapshot, disabled) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
  })
  const page = await context.newPage()
  page.setDefaultTimeout(20000)
  const engine = browser.browserType().name()
  const channel = disabled ? 'static' : 'api'
  const requests = [],
    errors = []
  const works = snapshot.editions[0].works
  const files = () => requests.filter((path) => path.endsWith('.png'))
  const scans = engine === 'chromium'
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (req) => {
    const path = new URL(req.url()).pathname
    if (path.includes('/desktop/')) requests.push(path)
  })
  try {
    await home(page, base)
    await expect(page.locator('.dock a')).toHaveCount(5)
    assert.equal(requests.filter((path) => path.includes('/media/')).length, 0)
    if (disabled) assert.equal(requests.length, 0)
    await page.goto(base + '#/wallpapers?art=' + mobile.slug)
    await expect(page.locator('.editor h1')).toContainText(mobile.title)
    await page.goto(base + '#/wallpapers')
    await page.locator('.grid [data-save="' + mobile.id + '"]').click()
    await expect(page.locator('.grid [data-save="' + mobile.id + '"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await page.setViewportSize({ width: 390, height: 844 })
    await page.locator('#desktop-entry').click()
    await expect(page.locator('.tile')).toHaveCount(2)
    await expect(page.locator('.scene img')).toBeVisible()
    await expect(button(page, 'Play slideshow')).toBeVisible()
    assert.ok(
      requests.some((p) =>
        disabled ? p.endsWith('/desktop/catalog.json') : p === '/api/v1/desktop/catalog',
      ),
    )
    await dimensions(page, '.cinema')
    if (scans) await accessibility(page)
    // Establish keyboard focus after the last viewport resize. Compare the
    // same controls before and after the slide change, including their sizes.
    await page.locator('.cinema').focus()
    const before = await positions(page)
    await page.locator('.cinema').press('ArrowRight')
    await expect(page.locator('.cinema h2')).toHaveText(works[1].title)
    await expect(page.locator('.scene')).toHaveCount(1)
    const after = await positions(page)
    assert.deepEqual(
      after.map((el) => el.name),
      before.map((el) => el.name),
    )
    for (const [i, { name, box }] of after.entries()) {
      const initial = before[i].box
      assert.ok(
        box.every((v, j) => Math.abs(v - initial[j]) <= 1),
        engine + ' ' + channel + ' ' + name + ' moved from [' + initial + '] to [' + box + ']',
      )
    }
    await page.locator('.cinema').press('ArrowLeft')
    await expect(page.locator('.cinema h2')).toHaveText(works[0].title)
    assert.equal(files().length, 0)
    const view = page.locator('.detail')
    let downloads = 0
    for (const w of works) {
      await page.locator('#desktop-' + w.id).click()
      await expect(view.locator('h1')).toHaveText(w.title)
      const { qhd, fullHd, uhd } = w.downloads
      const versions = uhd ? [qhd, fullHd, uhd] : [qhd, fullHd]
      const resolution = view.getByRole('button', { name: /^Resolution,/ })
      await button(view, 'Save to favorites').click()
      await button(view, 'Preview').click()
      await expect(button(view, 'Clean')).toHaveAttribute('aria-pressed', 'true')
      await button(view, 'Windows 11').click()
      await expect(view.locator('.frame .folders')).toBeVisible()
      await button(view, 'macOS').click()
      await dimensions(page, '.frame .layers.mac')
      if (scans && w.content === 'character') await accessibility(page)
      assert.equal(files().length, downloads)
      for (const [index, file] of versions.entries()) {
        await resolution.click()
        const choices = page.getByRole('listbox', { name: 'Resolution' }).getByRole('option')
        await expect(choices).toHaveCount(versions.length)
        await choices.nth(index).click()
        const inject = downloads === 0
        if (inject) {
          await page.route('**/desktop/' + file.path, (route) => route.fulfill({ status: 503 }), {
            times: 1,
          })
          await button(view, 'Download').click()
          await expect(view.getByRole('alert')).toBeVisible()
          downloads++
        }
        await download(page, view, file, inject)
        downloads++
        assert.equal(files().length, downloads)
      }
      await button(view, 'Back to artwork').click()
      await button(view, 'Back to Desktop').click()
      // router.back() schedules a history traversal. Do not race it with the
      // next card or navigation to Saved, especially in WebKit.
      await expect(view).toHaveCount(0)
      await expect(page.locator('#desktop-' + w.id)).toBeFocused()
    }
    await page.goto(base + '#/favorites')
    await expect(page.locator('.formats span')).toHaveText(['3', '1', '2'])
    await dimensions(page, '.mixed')
    if (scans) await accessibility(page)
    await page.locator('.saved-wide a').first().click()
    await expect(view.locator('h1')).toHaveText(works[1].title)
    await button(view, 'Next artwork').click()
    await expect(view.locator('h1')).toHaveText(works[0].title)
    await button(view, 'Back to Saved').click()
    await expect(page.locator('.saved-wide a').first()).toBeFocused()
    if (disabled) await rollback(page, base, disabled, requests, works)
    assert.equal(files().length, downloads)
    assert.deepEqual(errors, [])
    console.log(
      'Desktop verified',
      engine,
      channel,
      sizes.length,
      'widths',
      downloads - 1,
      'files + 503 retry',
    )
  } finally {
    await context.close()
  }
}

export async function checkProjections(site, api, snapshot) {
  const server = await preview({
    configFile: false,
    publicDir: false,
    build: { outDir: site },
    preview: {
      host: '127.0.0.1',
      port: 0,
      open: false,
      proxy: { '/api/': api, '/media/v1/': api },
    },
  })
  try {
    const base = 'http://127.0.0.1:' + server.httpServer.address().port + '/'
    for (const path of ['enabled/desktop/catalog.json', 'api/v1/desktop/catalog']) {
      const response = await fetch(base + path)
      assert.equal(response.status, 200)
      assert.deepEqual(await response.json(), snapshot)
    }
    for (const engine of [chromium, firefox, webkit]) {
      const browser = await engine.launch()
      try {
        await desktopJourney(browser, base + 'enabled/', snapshot, base + 'disabled/')
        await desktopJourney(browser, base + 'origin/', snapshot)
      } finally {
        await browser.close()
      }
    }
  } finally {
    await server.close()
  }
}
