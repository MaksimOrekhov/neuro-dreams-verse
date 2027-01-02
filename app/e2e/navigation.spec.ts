import { live } from '../src/content/live'
import { test, expect } from '@playwright/test'
import { expandGallery, checkGallery, button, ready, seed } from './helpers'

test('all pages, bookmarks and rapid navigation under the Pages subpath @critical', async ({
  page,
}) => {
  await page.goto('./')
  await ready(page)
  const nav = (name: string) => page.locator('.dock a[href="#/' + name + '"]')
  await nav('collections').click()
  await expect(page.locator('h1')).toHaveText('Collections')
  await page.locator('a[href="#/collections/gothic"]').first().click()
  await expect(page.locator('h1')).toHaveText('Gothic')
  await button(page, 'Save collection, Gothic').click()
  await page.reload()
  await expect(button(page, 'Remove collection from Saved, Gothic')).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await nav('saved').click()
  await page.locator('.parts a[href$="view=series"]').click()
  await expect(page.locator('.series')).toContainText('Gothic')
  for (const name of ['home', 'gallery', 'collections', 'saved', 'gallery']) await nav(name).click()
  await expect(page).toHaveURL(/\/neuro-dreams-verse\/#\/gallery$/)
  await checkGallery(page, live.works)
})

test('direct preview, replace, reload and Back/Forward keep the parent filters @critical', async ({
  page,
}) => {
  await page.goto('./#/wallpapers?theme=gothic&art=red-eclipse')
  await expect(page.locator('.editor h1')).toHaveText('Red Eclipse')
  const entries = await page.evaluate(() => history.length)
  await page.locator('.editor [data-act="next"]').click()
  await expect(page.locator('.editor h1')).toHaveText('Crimson Rose')
  await page.reload()
  await expect(button(page, 'Back from preview')).toBeFocused()
  expect(await page.evaluate(() => history.length)).toBe(entries)
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/#\/wallpapers\?theme=gothic$/)
  await expect(page.locator('.grid article')).toHaveCount(2)
  await page.goForward()
  await expect(page.locator('.editor h1')).toHaveText('Crimson Rose')
  await page.goBack()
  await expect(page.locator('.editor')).toHaveCount(0)
})

test('keyboard, reduced motion, preview opener and scroll restoration', async ({ page }) => {
  await page.goto('./#/home')
  await expect(page.getByTitle('Start slideshow')).toBeVisible()
  // Combined fixtures also contain live releases. The second card changes with publication.
  const nextId = Number(
    await page.locator('.seat[data-current=true] + .seat').getAttribute('data-card'),
  )
  const nextWork = live.works.find((work) => work.id === nextId)!
  await button(page, 'Next artwork').focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.deck')).toHaveAttribute('data-slide', '2')
  await expect(page.locator('h1')).toHaveText(nextWork.title)
  await page.locator('.dock a[href="#/gallery"]').click()
  // Home still has a visible h1 while the lazy Gallery route is loading.
  await expect(page).toHaveURL(/#\/gallery$/)
  await expect(page.locator('h1')).toHaveText('Gallery')
  await ready(page)
  await page.evaluate(() => window.scrollTo(0, 480))
  await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(480, 0)
  await page.reload()
  await expect(page).toHaveURL(/#\/gallery$/)
  await expect(page.locator('h1')).toHaveText('Gallery')
  await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(480, 0)
  await expandGallery(page)
  const tile = page.getByRole('link', { name: 'Preview Foxfire', exact: true })
  await tile.scrollIntoViewIfNeeded()
  await expect(tile).toBeEnabled()
  await tile.focus()
  await expect(tile).toBeFocused()
  const openerY = await page.evaluate(() => scrollY)
  await page.keyboard.press('Enter')
  await expect(button(page, 'Back from preview')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(tile).toBeFocused()
  await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(openerY, 0)
  await button(page, 'Search artworks').click()
  await expect(page.getByRole('searchbox')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(button(page, 'Search artworks')).toBeFocused()
})

test('mobile search, filter sheet and sorting persist after reload', async ({ page }) => {
  await page.goto('./#/wallpapers')
  await button(page, 'Filters').click()
  await page.locator('[data-act=draft-theme]').click()
  await page.getByRole('option', { name: 'Gothic', exact: true }).click()
  await button(page, 'Red').click()
  await button(page, 'Show 2 artworks').click()
  await page.locator('[data-act=sort]').click()
  await page.getByRole('option', { name: 'Oldest' }).click()
  await expect(page.locator('.grid .target').first()).toHaveAccessibleName('Crimson Rose')
  await button(page, 'Search artworks').click()
  await page.getByRole('searchbox').fill('rose')
  await expect(page.locator('.grid article')).toHaveCount(1)
  await page.reload()
  await expect(page.getByRole('searchbox')).toHaveValue('rose')
  expect(Object.fromEntries(new URLSearchParams(page.url().split('?')[1]))).toMatchObject({
    theme: 'gothic',
    palette: 'red',
    sort: 'oldest',
    q: 'rose',
  })
  await expect(page.getByRole('link', { name: 'Crimson Rose', exact: true })).toBeVisible()
})

test('legacy sidebar preference, filters and compact grid persist', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 })
  await seed(page, { compact: true })
  await page.goto('./#/wallpapers')
  await button(page, 'Compact grid').click()
  await page.locator('[data-act=light]').click()
  const darkCount = live.works.filter((work) => work.light === 'Dark').length
  await page.getByRole('option', { name: 'Dark', exact: true }).click()
  await expect(page.locator('.grid article')).toHaveCount(darkCount)
  await page.reload()
  expect(await page.evaluate(() => localStorage.getItem('ndv.compact'))).toBe('true')
  await expect(button(page, 'Compact grid')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.grid article')).toHaveCount(darkCount)
})

test('design system preview uses demo state and audit decodes all artwork', async ({ page }) => {
  // Decode the complete audit inventory even on a busy CI runner.
  test.setTimeout(60_000)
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
      timeout: 45_000,
    },
  )
})

test('secondary themes filter Mobile and Saved, with a link back from the work', async ({
  page,
}) => {
  const sample = live.works.find((w) => w.id === 10010)!
  await seed(page, { saved: [10010, 10006] })
  await page.goto('./#/gallery')
  await button(page, 'Filters').click()
  await page.locator('[data-act=draft-theme]').click()
  await page.getByRole('option', { name: 'Royalty', exact: true }).click()
  await page.getByRole('button', { name: /Show \d+ artworks?/ }).click()
  await expect(page).toHaveURL(/theme=royalty/)
  await expect(page.getByRole('link', { name: sample.title, exact: true })).toBeVisible()
  await page.goto('./#/saved?theme=royalty')
  await expect(page.locator('.grid article')).toHaveCount(1)
  await expect(page.locator('.grid .target')).toHaveAccessibleName(sample.title)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('./#/work/' + sample.slug)
  await expect(page.locator('.tags a[href$="theme=royalty"]')).toBeVisible()
  await page.locator('.tags a[href$="theme=fantasy"]').click()
  await expect(page).toHaveURL(/gallery\?theme=fantasy/)
  await page.locator('[data-act=filter]').click()
  await page.getByRole('option', { name: 'Fashion', exact: true }).click()
  await expect(page).toHaveURL(/theme=fashion/)
  await expect(page.getByRole('link', { name: 'Pearl Orbit', exact: true })).toBeVisible()
  await page.goto('./#/gallery?theme=celestial')
  await expect(page.getByRole('link', { name: 'Moonveil', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Pearl Orbit', exact: true })).toHaveCount(0)
})
