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
