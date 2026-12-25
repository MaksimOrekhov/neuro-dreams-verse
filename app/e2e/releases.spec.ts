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
