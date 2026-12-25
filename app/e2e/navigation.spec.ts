import { live } from '../src/content/live'
import { test, expect } from '@playwright/test'
import { button, ready } from './helpers'

test('all pages, bookmarks and rapid navigation under the Pages subpath @critical', async ({
  page,
}) => {
  await page.goto('./')
  await ready(page)
  const nav = (name: string) => page.locator('#sections a[href="#/' + name + '"]')
  await nav('collections').click()
  await expect(page.locator('h1')).toHaveText('Collections')
  await page.locator('a[href="#/collections/gothic"]').first().click()
  await expect(page.locator('h1')).toHaveText('Gothic')
  await button(page, 'Save collection').click()
  await page.reload()
  await expect(button(page, 'Save collection')).toHaveAttribute('aria-pressed', 'true')
  await nav('favorites').click()
  await expect(page.locator('.pins')).toContainText('Gothic')
  for (const name of ['home', 'wallpapers', 'collections', 'favorites', 'wallpapers'])
    await nav(name).click()
  await expect(page).toHaveURL(/\/neuro-dreams-verse\/#\/wallpapers$/)
  await expect(page.locator('article.catalog')).toHaveCount(live.works.length)
})

test('direct preview, replace, reload and Back/Forward keep the parent filters @critical', async ({
  page,
}) => {
  await page.goto('./#/wallpapers?theme=gothic&art=red-eclipse')
  await expect(page.locator('dialog h2')).toHaveText('Red Eclipse')
  const entries = await page.evaluate(() => history.length)
  await page.locator('dialog [aria-label="Next wallpaper"]').click()
  await expect(page.locator('dialog h2')).toHaveText('Crimson Rose')
  await page.reload()
  await expect(button(page, 'Close preview')).toBeFocused()
  expect(await page.evaluate(() => history.length)).toBe(entries)
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/#\/wallpapers\?theme=gothic$/)
  await expect(page.locator('article.catalog')).toHaveCount(2)
  await page.goForward()
  await expect(page.locator('dialog h2')).toHaveText('Crimson Rose')
  await page.goBack()
  await expect(page.locator('dialog')).toHaveCount(0)
})

test('keyboard, reduced motion, preview opener and scroll restoration', async ({ page }) => {
  await page.goto('./#/home')
  await expect(button(page, 'Play slideshow')).toBeVisible()
  await button(page, 'Next wallpaper').focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('h1')).toHaveText('Crimson Rose')
  await page.locator('#sections a[href="#/wallpapers"]').click()
  await ready(page)
  await page.evaluate(() => window.scrollTo(0, 480))
  await page.reload()
  await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(480, 0)
  const tile = button(page, 'Myth Foxfire')
  await tile.scrollIntoViewIfNeeded()
  await expect(tile).toBeEnabled()
  await tile.focus()
  await expect(tile).toBeFocused()
  const openerY = await page.evaluate(() => scrollY)
  await page.keyboard.press('Enter')
  await expect(button(page, 'Close preview')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(tile).toBeFocused()
  await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(openerY, 0)
  await button(page, 'Search').click()
  await expect(page.getByRole('searchbox')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(button(page, 'Search')).toBeFocused()
})

test('mobile search, filter sheet and sorting persist after reload', async ({ page }) => {
  await page.goto('./#/wallpapers')
  await page.locator('.filters').getByText('Gothic').click()
  await button(page, 'Filters').click()
  await page.getByRole('dialog').getByText('Red', { exact: true }).click()
  await button(page, 'Show 2 results').click()
  await page.getByLabel('Sort wallpapers').click()
  await page.getByRole('option', { name: 'Oldest' }).click()
  await expect(page.locator('.grid .tile').first()).toHaveAccessibleName('Gothic Crimson Rose')
  await button(page, 'Search').click()
  await page.getByRole('searchbox').fill('rose')
  await expect(page.locator('.grid article')).toHaveCount(1)
  await page.reload()
  await expect(page.getByRole('searchbox')).toHaveValue('rose')
  await expect(page).toHaveURL(/theme=gothic.*palette=red.*sort=oldest.*q=rose/)
  await expect(button(page, 'Gothic Crimson Rose')).toBeVisible()
})

test('desktop sidebar preference, filters and compact grid persist', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.goto('./#/wallpapers')
  await button(page, 'Collapse sidebar').click()
  await button(page, 'Compact grid').click()
  await button(page, 'Filters').click()
  const darkCount = live.works.filter((work) => work.light === 'Dark').length
  await page.locator('#advanced').getByText('Dark', { exact: true }).click()
  await expect(page.locator('.grid article')).toHaveCount(darkCount)
  await page.reload()
  await expect(button(page, 'Expand sidebar')).toBeVisible()
  await expect(button(page, 'Compact grid')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.grid article')).toHaveCount(darkCount)
})

test('design system preview uses demo state and audit decodes all artwork', async ({ page }) => {
  await page.goto('./design-system/')
  await ready(page)
  await button(page, 'View artwork').click()
  await expect(page.locator('dialog h2')).toHaveText('Foxfire')
  await button(page, 'Close preview').click()
  expect(await page.evaluate(() => localStorage.length)).toBe(0)
  const count = new Set([
    ...live.works.map((w) => w.variants.download.url),
    './media/holly-archer-v1-download.webp',
  ]).size
  await page.goto('./audit/')
  await expect(page.getByRole('status')).toContainText(
    count + ' of ' + count + ' originals passed',
    {
      timeout: 20000,
    },
  )
})
