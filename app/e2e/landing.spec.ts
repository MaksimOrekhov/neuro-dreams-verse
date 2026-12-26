import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import historyData from '../src/content/published.json' with { type: 'json' }
import type { Edition } from '../src/content/live'
import { publicCatalog } from '../src/content/publicCatalog'
const catalog = publicCatalog(historyData as Edition[])
const release = catalog.releases[0]
const work = catalog.works.find((w) => w.id === release.cover)!
const root = 'http://127.0.0.1:4191/'
const project = root + 'neuro-dreams-verse/'
const collection = 'collections/' + release.slug + '/'
const art = 'wallpapers/' + work.slug + '/'
test('static HTML and editorial links without JS @critical', async ({ browser }) => {
  const page = await browser.newPage({ javaScriptEnabled: false })
  try {
    for (const base of [root, project]) {
      expect((await page.goto(base + collection))?.status()).toBe(200)
      await expect(page.locator('h1')).toHaveText(release.title)
      const links = page.locator('.grid').first().locator('a')
      await expect(links).toHaveCount(release.members.length)
      for (const [i, id] of release.members.entries())
        await expect(links.nth(i)).toHaveAttribute(
          'href',
          'wallpapers/' + catalog.works.find((w) => w.id === id)!.slug + '/',
        )
      await links.nth(release.members.indexOf(work.id)).click()
      await expect(page).toHaveURL(base + art)
      await expect(page.locator('h1')).toHaveText(work.title)
      const portrait = page.locator('img.portrait')
      await expect(portrait).toBeVisible()
      await expect(portrait).toHaveAttribute('src', work.variants.preview.url)
      expect((await page.request.get(base + work.variants.preview.url)).status()).toBe(200)
    }
  } finally {
    await page.close()
  }
})
test('public layout, keyboard, accessibility and metadata @critical', async ({ page }) => {
  test.setTimeout(90000)
  const errors: string[] = []
  await page.addInitScript(() => {
    if (!PerformanceObserver.supportedEntryTypes.includes('layout-shift')) return
    let shift = 0
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const change = entry as PerformanceEntry & { hadRecentInput: boolean; value: number }
        if (!change.hadRecentInput) shift += change.value
      }
      if (shift > 0.05) console.error('Unexpected layout shift', shift)
    }).observe({ type: 'layout-shift', buffered: true })
  })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('request', (r) => {
    if (r.url().includes('-download.')) errors.push(r.url())
  })
  for (const path of [collection, art]) {
    await page.goto(project + path)
    await page.reload()
    await expect(page.locator('link[rel=canonical]')).toHaveCount(1)
    for (const key of [
      'description',
      'og:title',
      'og:type',
      'og:description',
      'og:site_name',
      'og:url',
      'og:image',
      'og:image:alt',
      'og:image:width',
      'og:image:height',
      'og:image:type',
      'twitter:card',
      'twitter:title',
      'twitter:description',
      'twitter:image',
      'twitter:image:alt',
    ]) {
      await expect(
        page.locator('meta[name="' + key + '"],meta[property="' + key + '"]'),
      ).toHaveAttribute('content', /.+/)
    }
    await page.locator('button.primary').press('Tab')
    await expect(page.locator('button').nth(1)).toBeFocused()
    for (const width of [320, 390, 430, 768, 800, 1024, 1280, 1440, 1920, 844]) {
      await page.setViewportSize({ width, height: width === 844 ? 390 : 850 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      )
      if (width === 390 || width === 1440) {
        const result = await new AxeBuilder({ page }).analyze()
        expect(result.violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([])
      }
    }
  }
  expect(errors).toEqual([])
})
test('canonical sharing, favorites and preview history @critical', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', {
      value: (data: ShareData) => sessionStorage.setItem('sent', data.url!),
    })
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: (url: string) => sessionStorage.setItem('copied', url) },
    })
  })
  for (const path of [collection, art]) {
    await page.goto(project + path + '?q=private')
    const canonical = await page.locator('link[rel=canonical]').getAttribute('href')
    await page.getByRole('button', { name: 'Share', exact: true }).click()
    await page.getByRole('button', { name: 'Copy link' }).click()
    expect(await page.evaluate(() => [sessionStorage.sent, sessionStorage.copied])).toEqual([
      canonical,
      canonical,
    ])
  }
  await page.locator('.favorite').click()
  await page.reload()
  await expect(page.locator('.favorite')).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Preview', exact: true }).press('Enter')
  await expect(page.locator('dialog .primary')).toBeEnabled()
  await page.goBack()
  await expect(page.locator('dialog')).toHaveCount(0)
  await page.goForward()
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('dialog .primary').click(),
  ])
  expect(file.suggestedFilename()).toMatch(/\.jpg$/i)
  await page.keyboard.press('Escape')
  await expect(page.locator('dialog')).toHaveCount(0)
  await page.goto(project + '#/wallpapers?art=' + work.slug)
  await expect(page.locator('dialog')).toBeVisible()
  await page.getByRole('button', { name: 'Copy wallpaper link' }).click()
  expect(await page.evaluate(() => sessionStorage.copied)).toContain('/' + art)
})
