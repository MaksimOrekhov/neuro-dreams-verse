import { test, expect } from '@playwright/test'
import { publicCatalog } from '../src/content/publicCatalog'
import type { Edition } from '../src/content/live'
import editions from '../src/content/published.json' with { type: 'json' }

test.use({ baseURL: 'http://127.0.0.1:4189/neuro-dreams-verse/' })
const live = publicCatalog(editions as Edition[])

test('public gallery contains only published editions @critical', async ({ page }) => {
  await page.goto('./#/collections')
  await expect(page.locator('.volumes a[href^="#/collections/"]')).toHaveCount(live.releases.length)
  await page.goto('./#/wallpapers')
  await expect(page.locator('article.catalog .tile')).toHaveCount(live.works.length)
  await page.goto('./#/home')
  await expect(page.locator('.home .posters a')).toHaveCount(live.home.collections.length)
  await expect(page.locator('.theme-link')).toHaveAttribute(
    'href',
    '#/collections/' + live.releases.at(-1)!.slug,
  )
})

test('pilot is retired from search and the deployment receipt', async ({ page, request }) => {
  const index = await (await request.get('./revision.json')).json()
  expect(index.releases.map((r: { release: string }) => r.release)).not.toContain('winter-watch')
  await page.goto('./#/wallpapers?q=Holly%20Archer')
  await expect(page.locator('.library .empty')).toBeVisible()
  await expect(page.locator('article.catalog')).toHaveCount(0)
})

for (const release of live.releases) {
  test('published release ' + release.slug + ' @critical', async ({ page }) => {
    await page.goto('./#/collections')
    await page.locator('a[href="#/collections/' + release.slug + '"]').click()
    await expect(page.locator('h1')).toHaveText(release.title)
    const tiles = page.locator('article.catalog .tile')
    await expect(tiles).toHaveCount(release.members.length)
    const cover = live.works.find((w) => w.id === release.cover)!
    await page.getByRole('button', { name: cover.theme + ' ' + cover.title, exact: true }).click()
    await expect(page.locator('dialog .primary')).toBeEnabled()
    await page.reload()
    await expect(page.locator('dialog h2')).toHaveText(cover.title)
    await expect(page.locator('dialog a[download]')).toHaveAttribute(
      'href',
      cover.variants.download.url,
    )
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  })
}

test('the shipped revision includes the real public catalog and resolves search', async ({
  page,
  request,
}) => {
  const index = await (await request.get('./revision.json')).json()
  const releases = live.releases
  expect(index.releases.map((r: { release: string }) => r.release)).toEqual(
    releases.map((r) => r.id),
  )
  for (const release of releases) {
    const work = live.works.find((w) => w.id === release.cover)!
    await page.goto('./#/wallpapers?q=' + encodeURIComponent(work.title))
    await expect(
      page.getByRole('button', { name: work.theme + ' ' + work.title, exact: true }),
    ).toBeVisible()
    await page.goto('./#/wallpapers?art=' + work.slug)
    await expect(page.locator('dialog h2')).toHaveText(work.title)
    await expect(page.locator('dialog a[download]')).toHaveAttribute(
      'href',
      work.variants.download.url,
    )
  }
})

test('published covers and preview at narrow and wide sizes @critical', async ({ page }) => {
  const release =
    live.releases.find((r) => r.slug === 'steel-flame-and-sunlight') ?? live.releases.at(-1)!
  const cover = live.works.find((w) => w.id === release.cover)!
  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 900 })
    await page.goto('./#/collections')
    if (live.releases.length === 1) {
      await expect(page.locator('.volumes .cover img')).toHaveAttribute(
        'src',
        cover.variants.preview.url,
      )
    }
    await page.goto('./#/home')
    if (live.releases.length === 1)
      await expect(page.locator('.posters img')).toHaveAttribute('src', cover.variants.preview.url)
    await expect(page.locator('.feature-title h1')).toBeVisible()
    await page.goto('./#/collections/' + release.slug)
    await page.locator('article.catalog .tile').first().click()
    const dialog = page.locator('dialog[open]')
    const next = dialog.getByRole('button', { name: 'Next wallpaper' })
    let top
    const tints = new Set()
    for (let n = 0; n < release.members.length; n++) {
      await expect(dialog.locator('.primary')).toBeEnabled()
      const y = await dialog.locator('.choices').evaluate((el) => el.getBoundingClientRect().top)
      if (top === undefined) top = y
      expect(Math.abs(top - y)).toBeLessThan(1)
      tints.add(await dialog.evaluate((el) => getComputedStyle(el).getPropertyValue('--tint')))
      if (n + 1 < release.members.length) {
        const title = await dialog.locator('h2').innerText()
        await next.click()
        await expect(dialog.locator('h2')).not.toHaveText(title)
      }
    }
    if (release.slug === 'steel-flame-and-sunlight') expect(tints.size).toBe(4)
    await dialog.getByRole('button', { name: 'Close preview' }).click()
    await expect(dialog).toHaveCount(0)
  }
})
