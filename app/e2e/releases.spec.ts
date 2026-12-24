import { test, expect } from '@playwright/test'
import { live } from '../src/content/live'
import { manifest } from '../src/content/manifest'

for (const release of live.releases.slice(manifest.releases.length)) {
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
  const releases = live.releases.slice(manifest.releases.length)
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
