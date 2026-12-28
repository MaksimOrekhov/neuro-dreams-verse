import { test, expect } from '@playwright/test'
import { button, seed } from './helpers'
import { publicCatalog } from '../src/content/publicCatalog'
import type { Edition } from '../src/content/live'
import editions from '../src/content/published.json' with { type: 'json' }

test.use({ baseURL: 'http://127.0.0.1:4189/neuro-dreams-verse/' })
const live = publicCatalog(editions as Edition[])
const group = live.releases.at(-1)!
const work = live.works.find((w) => w.id === group.members[0])!
const path = './wallpapers/' + work.slug + '/'

test('public Search hands focus to the gallery and Back cancels pending filing @critical', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.goto(path)
  await page.locator('.search-nav').click()
  await expect(page.locator('[data-act=search]')).toBeFocused()
  await page.locator('.grid a.target').first().click()
  await button(page, 'Folders').click()
  await page.locator('input[name=newFolder]').fill('A draft')
  await page.goBack()
  await expect(page.locator('.world.on-gallery')).toBeVisible()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
})

test('public Preview retries its chunk without losing campaign parameters or history @critical', async ({
  page,
}) => {
  const entry = path + '?utm_source=local'
  const chunk = /\/assets\/Preview-[^/]+\.js$/
  await page.route(chunk, (route) => route.abort('connectionreset'))
  await page.goto(entry)
  await page.locator('#app[data-hydrated] #work-preview').click()
  const retry = page.locator('.notice.show').getByRole('button', { name: 'Retry' })
  await expect(retry).toBeVisible()
  await page.unroute(chunk)
  await retry.click()
  await expect(page.locator('.editor h1')).toBeVisible()
  await expect(page).toHaveURL(entry)
  await page.locator('.editor [data-act=back]').click()
  await expect(page.locator('.work h1')).toBeVisible()
  await expect(page).toHaveURL(entry)
})

test('the mobile clipboard fallback survives closing More but not leaving the artwork @critical', async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', { value: undefined }),
  )
  await page.goto('./#/gallery')
  await page.locator('.grid a.target').first().click()
  await page.locator('.work [data-act=more]').click()
  await page.locator('dialog[open] [data-act=copy]').click()
  await expect(page.locator('dialog[open] input')).toHaveValue(/\/wallpapers\/[a-z0-9-]+\/$/)
  await expect(page).not.toHaveURL(/panel=/)
  await page.goBack()
  await expect(page.locator('.world.on-gallery')).toBeVisible()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
})

test('legacy mixed case links keep the collection order in Preview @critical', async ({ page }) => {
  await page.goto('./#/collections/' + group.slug.toUpperCase() + '?art=' + work.slug)
  await expect(page.locator('.editor h1')).toBeVisible()
  if (group.members.length > 1)
    await expect(page.locator('.editor .count')).toHaveText('1 / ' + group.members.length)
})

test('the artwork Back button returns to the referring public collection @critical', async ({
  page,
}) => {
  const collection = './collections/' + group.slug + '/'
  const hydrated = page.locator('#app[data-hydrated="true"]')
  await page.goto(collection)
  await hydrated.locator('.within .grid a.target').first().click()
  await expect(page).toHaveURL(path)
  // Public documents render the button before Vue attaches its Back handler.
  await expect(hydrated.locator('.work h1')).toBeVisible()
  await expect(hydrated.locator('.work h1')).toHaveText(work.title)
  await hydrated.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(page).toHaveURL(collection)
  await expect(hydrated.locator('.collection h1')).toHaveText(group.title)
})

test('an offline image does not cover the Save button @critical', async ({ page }) => {
  await page.route(/-((thumb)|(preview)|(download))\.webp$/, (r) => r.abort())
  await page.goto('./#/gallery')
  const item = page.locator('.grid article').first()
  await expect(item.locator('.picture.failed')).toBeVisible()
  const save = item.locator('[data-save]')
  await save.click()
  await expect(save).toHaveAttribute('aria-pressed', 'true')
})

test('unavailable collection bookmarks remain visible and stored @critical', async ({ page }) => {
  await seed(page, { collections: ['future-test'] })
  await page.goto('./#/saved?view=series')
  await expect(page.locator('.missing')).toContainText('1 unavailable collection')
  await expect(page.getByText('No collections saved yet')).toHaveCount(0)
  expect(await page.evaluate(() => JSON.parse(localStorage['ndv.collections']))).toEqual([
    'future-test',
  ])
})

test('rapid Preview re-entry shares the pending device request @critical', async ({ page }) => {
  const id = 'apple-iphone-se-3rd-gen'
  await seed(page, { 'preferences.device': { id, recent: [id] } })
  let count = 0
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/devices.json', async (route) => {
    count++
    await gate
    await route.continue()
  })
  await page.goto('./#/home')
  await page.locator('#deck-preview').click()
  await expect.poll(() => count).toBe(1)
  await page.locator('.editor [data-act=back]').click()
  await page.locator('#deck-preview').click()
  await expect(page.locator('.editor [data-act=jpg]')).toBeDisabled()
  release()
  await expect(page.locator('.editor')).toHaveAttribute('data-device', id)
  await expect(page.locator('.editor [data-act=jpg]')).toBeEnabled()
  expect(count).toBe(1)
})
