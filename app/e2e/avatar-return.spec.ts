import { test, expect, type Page } from '@playwright/test'

const app = './?avatar=true#'
const slug = 'pearl-orbit'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const collection = '/collections/in-the-round'

async function save(page: Page, destination: string) {
  await button(page, '256 px').click()
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    button(page, 'Download PNG').click(),
  ])
  expect(await file.failure()).toBeNull()
  await button(page, 'Back to ' + destination).click()
}

async function reloadPanel(page: Page, name: string) {
  const panel = page.locator('dialog[open]')
  await expect(panel).toBeVisible()
  await page.reload()
  await expect(panel).toBeVisible()
  expect(await page.evaluate(() => history.state.galleryPanel)).toBe(name)
}

const lists = {
  Saved: '/saved?view=all&sort=name-a-z',
  Gallery: '/gallery?palette=blue&sort=name-a-z',
  Collection: collection + '?sort=name-a-z',
}

for (const [source, path] of Object.entries(lists)) {
  for (const change of [false, true]) {
    test(`Avatar @critical restores ${source} after fullscreen reload and export${change ? ' with new artwork' : ''}`, async ({
      page,
    }) => {
      if (source === 'Saved') {
        await page.goto(app + collection)
        await button(page, 'Save all').click()
        await expect(button(page, 'All saved')).toBeDisabled()
        await button(page, 'Dismiss').click()
      }
      await page.goto(app + path)
      const card = page.locator('.grid a[href$="/work/pearl-orbit"]')
      await expect(card).toBeVisible()
      await page.evaluate(() => document.fonts.ready)
      await card.evaluate((el) => {
        el.scrollIntoView({ block: 'center', behavior: 'instant' })
        // Leave room for font metrics to settle at the bottom of short lists.
        window.scrollBy({ top: -64, behavior: 'instant' })
      })
      const url = page.url()
      const origin = () => page.evaluate(() => ({ y: scrollY, position: history.state.position }))
      const start = await origin()
      await card.click()
      await page.locator('#work-full').click()
      await reloadPanel(page, 'full')
      await page.locator('#full-avatar').click()
      await expect(page.locator('#portrait')).toBeVisible()
      expect(new URL(page.url()).hash).toBe('#/avatar/' + slug)
      if (change) {
        await page.locator('.source').click()
        if (source === 'Saved') await reloadPanel(page, 'avatar-art')
        await page.locator('.options button').filter({ hasNotText: 'Pearl Orbit' }).first().click()
        await expect(page.locator('.source')).not.toContainText('Pearl Orbit')
      }
      await page.locator('#avatar-preview').click()
      if (change && source === 'Gallery') {
        await button(page, 'View alone').click()
        await reloadPanel(page, 'avatar-result')
        await page.goBack()
        await expect(page.locator('dialog[open]')).toHaveCount(0)
      }
      await save(page, source)
      await expect(page).toHaveURL(url)
      await expect(card).toBeFocused()
      await expect.poll(origin).toEqual(start)
    })
  }
}

test('Avatar @critical handles Back, Forward and reopening from Artwork', async ({ page }) => {
  await page.goto(app + lists.Gallery)
  const card = page.locator('.grid a[href$="/work/pearl-orbit"]')
  await card.click()
  await page.locator('#work-full').click()
  await reloadPanel(page, 'full')
  await page.locator('#full-avatar').click()
  await expect(page.locator('#portrait')).toBeVisible()
  await page.goBack()
  await expect(page.locator('#work-full')).toBeFocused()
  await page.goForward()
  await page.locator('#avatar-preview').click()
  await expect(page.locator('.proof header')).toContainText('Gallery')
  await page.goBack()
  await expect(page.locator('#avatar-preview')).toBeFocused()
  await page.goBack()
  await page.locator('#work-avatar').click()
  await page.locator('#avatar-preview').click()
  await save(page, 'Gallery')
  await expect(card).toBeFocused()
})

test('Avatar @critical direct entry has no list to pop', async ({ page }) => {
  await page.goto(app + '/avatar/' + slug)
  await page.locator('#avatar-preview').click()
  await save(page, 'Artwork')
  await expect(page.locator('#work-avatar')).toBeVisible()
  expect(new URL(page.url()).hash).toBe('#/work/' + slug)
})

// Generated public pages live in the production bundle, outside the hash app.
// Exercise the real public document by default and retain the explicit off check.
test('Avatar @critical respects the flag on the public artwork document', async ({ page }) => {
  const root = process.env.NDV_AVATAR_STATIC_URL || 'http://127.0.0.1:4191/'
  const url = new URL('wallpapers/' + slug + '/', root).href
  await page.route(url, async (route) => {
    const response = await route.fetch()
    await route.fulfill({
      response,
      headers: { ...response.headers(), 'referrer-policy': 'no-referrer' },
    })
  })
  await page.goto(url)
  await expect(page.locator('.world.on-work')).toBeVisible()
  const link = page.locator('#work-avatar')
  if (process.env.VITE_AVATAR_STUDIO === 'false') {
    await expect(link).toHaveCount(0)
    return
  }
  await link.click()
  await expect(page.locator('#portrait')).toBeVisible()
  expect(new URL(page.url()).hash).toBe('#/avatar/' + slug)
  await page.reload()
  await page.locator('#avatar-preview').click()
  await save(page, 'Artwork')
  await expect(page).toHaveURL(url)
  await expect(link).toBeVisible()
})
