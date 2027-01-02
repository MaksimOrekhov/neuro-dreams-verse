import { test, expect, type Page } from '@playwright/test'
import { button, seed } from './helpers'

const heart = (page: Page) => page.locator('[data-save="0"]')
const section = (page: Page, name: string) =>
  page.locator('.parts').getByRole('link', { name, exact: true })
async function deleteFolder(page: Page) {
  await button(page, 'Delete folder').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
}
const folder = { id: 'f', name: 'Portraits', ids: [0] }
for (const operation of ['unfile', 'delete']) {
  test(
    'Undo ' + operation + ' respects a newer favorite in a second tab @critical',
    async ({ page, context }) => {
      await seed(page, { saved: [0], folders: [folder] })
      await page.goto('./#/favorites?view=f')
      const other = await context.newPage()
      await other.goto('./#/wallpapers?sort=oldest')
      const save = heart(other)
      await expect(save).toHaveAttribute('aria-pressed', 'true')
      if (operation === 'unfile') {
        await button(page, 'Select').click()
        await button(page, 'Select Moonveil').click()
        await button(page, 'Unfile').click()
      } else {
        await deleteFolder(page)
      }
      const undo = button(page, 'Undo')
      await expect(undo).toBeVisible()
      await save.click()
      await expect(save).toHaveAttribute('aria-pressed', 'false')
      await save.click()
      await expect(save).toHaveAttribute('aria-pressed', 'true')
      await undo.click()
      await expect(
        page.getByText(
          operation === 'delete'
            ? 'Undo partially applied. Newer changes kept.'
            : 'Undo skipped. Newer changes kept.',
          { exact: true },
        ),
      ).toBeVisible()
      for (const tab of [page, other]) {
        await tab.reload()
        await expect(tab.locator('h1')).toBeVisible()
        expect(
          await tab.evaluate(() => [
            JSON.parse(localStorage['ndv.saved']),
            JSON.parse(localStorage['ndv.folders']),
          ]),
        ).toEqual([[0], [{ ...folder, ids: [] }]])
        await tab.goto('./#/favorites?view=f')
        await expect(tab.locator('.empty')).toContainText('This folder is empty')
      }
    },
  )
}

test('Undo reports a dependent save in another tab and a normal save @critical', async ({
  page,
  context,
}) => {
  await page.goto('./#/wallpapers?sort=oldest')
  await heart(page).click()
  await button(page, 'Undo').click()
  await expect(page.getByText('Undo applied', { exact: true })).toBeVisible()
  await expect(heart(page)).toHaveAttribute('aria-pressed', 'false')
  const other = await context.newPage()
  await other.goto('./#/wallpapers?sort=oldest')
  await other.locator('[data-save="1"]').first().click()
  await expect(page.locator('[data-save="1"]').first()).toHaveAttribute('aria-pressed', 'true')
  await heart(page).click()
  await expect(heart(other)).toHaveAttribute('aria-pressed', 'true')
  await other.goto('./#/favorites')
  await button(other, 'Select').click()
  await button(other, 'Select Moonveil').click()
  await button(other, 'Add to folder').click()
  await other.getByRole('dialog').getByRole('textbox').fill('Portraits')
  await button(other, 'Save artwork').click()
  await expect(other.locator('.pick')).toHaveCount(0)
  await button(page, 'Undo').click()
  await expect(page.getByText('Undo skipped. Newer changes kept.', { exact: true })).toBeVisible()
  for (const tab of [page, other]) {
    await tab.reload()
    await expect(tab.locator('h1')).toBeVisible()
    expect(await tab.evaluate(() => JSON.parse(localStorage['ndv.saved']))).toEqual([1, 0])
    expect(await tab.evaluate(() => JSON.parse(localStorage['ndv.folders']))).toMatchObject([
      { name: 'Portraits', ids: [0] },
    ])
  }
})

test('re-saving the same favorite in another tab invalidates Undo', async ({ page, context }) => {
  const other = await context.newPage()
  for (const tab of [page, other]) await tab.goto('./#/wallpapers?sort=oldest')
  const a = heart(page)
  const b = heart(other)
  await a.click()
  await expect(b).toHaveAttribute('aria-pressed', 'true')
  await b.click()
  await expect(a).toHaveAttribute('aria-pressed', 'false')
  await b.click()
  await expect(a).toHaveAttribute('aria-pressed', 'true')
  await button(page, 'Undo').click()
  await page.reload()
  for (const heart of [a, b]) await expect(heart).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(() => localStorage['ndv.saved'])).toBe('[0]')
})

test('bulk filing, removal, folder creation and Undo survive reload', async ({ page }) => {
  await seed(page, { saved: [0, 1] })
  await page.goto('./#/favorites')
  await button(page, 'Select').click()
  await button(page, 'Select all').click()
  await button(page, 'Add to folder').click()
  await page.getByRole('dialog').getByRole('textbox').fill('Portraits')
  await button(page, 'Save 2 artworks').click()
  await expect(page.locator('.pick')).toHaveCount(0)
  await section(page, 'Folders').click()
  await page.locator('.folders a').filter({ hasText: 'Portraits' }).click()
  await expect(page).toHaveURL(/view=/)
  await page.reload()
  await expect(page.locator('.grid article')).toHaveCount(2)
  await deleteFolder(page)
  await button(page, 'Undo').click()
  await expect(page.locator('.folders')).toContainText('Portraits')
  await section(page, 'Favorites').click()
  await button(page, 'Select').click()
  await button(page, 'Select all').click()
  await button(page, 'Remove').click()
  await expect(page.locator('.grid article')).toHaveCount(0)
  await button(page, 'Undo').click()
  await expect(page.locator('.grid article')).toHaveCount(2)
})

test('damaged storage recovers without clearing unrelated data @critical', async ({ page }) => {
  await seed(page, { saved: {}, folders: {}, dense: true, unrelated: 'intact' })
  await page.goto('./#/wallpapers?sort=oldest')
  await expect(page.locator('.storage-note')).toContainText('repaired')
  await heart(page).click()
  await page.reload()
  await expect(heart(page)).toHaveAttribute('aria-pressed', 'true')
  expect(
    await page.evaluate(() => [
      localStorage['ndv.recovery.saved.0'],
      localStorage['ndv.recovery.folders.0'],
      localStorage['ndv.unrelated'],
    ]),
  ).toEqual(['{}', '{}', '"intact"'])
})

test('storage denial keeps a usable in-memory library', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('Denied', 'SecurityError')
      },
    }),
  )
  await page.goto('./#/wallpapers?sort=oldest')
  const save = heart(page)
  await save.click()
  await expect(save).toHaveAttribute('aria-pressed', 'true')
  await button(page, 'Undo').click()
  await expect(save).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('.storage-note')).toHaveCount(1)
})

test('Guest move, rename and grouped Undo work without randomUUID on LAN', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(crypto, 'randomUUID', { value: undefined }))
  await seed(page, { saved: [0, 1], folders: [folder, { id: 'abc', name: 'Current', ids: [1] }] })
  await page.goto('./#/favorites?view=f')
  const modal = page.getByRole('dialog')
  const field = modal.getByRole('textbox')
  await button(page, 'Rename').click()
  await field.fill('  current ')
  await expect(modal.getByRole('alert')).toContainText('already in use')
  await field.fill('Previous')
  await modal.getByRole('button', { name: 'Rename', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Previous' })).toBeVisible()
  await button(page, 'Select').click()
  await button(page, 'Select all').click()
  await button(page, 'Move').click()
  await modal.getByRole('checkbox', { name: /Current/ }).check()
  await field.fill('Shared')
  await button(page, 'Move artwork').click()
  await expect(page.locator('.empty')).toContainText('This folder is empty')
  const savedFolders = () => page.evaluate(() => JSON.parse(localStorage['ndv.folders']))
  expect(await savedFolders()).toEqual([
    { id: 'f', name: 'Previous', ids: [] },
    { id: 'abc', name: 'Current', ids: [1, 0] },
    { id: expect.stringMatching(/^[0-9a-f]{32}$/), name: 'Shared', ids: [0] },
  ])
  await button(page, 'Undo').click()
  await page.reload()
  await expect(page.locator('.grid article')).toHaveCount(1)
  expect(await savedFolders()).toEqual([
    { ...folder, name: 'Previous' },
    { id: 'abc', name: 'Current', ids: [1] },
  ])
  expect(await page.evaluate(() => localStorage['ndv.saved'])).toBe('[0,1]')
})

test('Saved tabs remain in view on a narrow phone and expose the active section', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await seed(page, { saved: [0], recent: [0] })
  await page.goto('./#/saved?view=downloads')
  const tab = section(page, 'Downloads')
  await expect(tab).toHaveAttribute('aria-current', 'page')
  await expect(tab).toBeInViewport({ ratio: 0.98 })
  await tab.focus()
  await page.keyboard.press('Home')
  const first = section(page, 'Favorites')
  await expect(first).toBeFocused()
  await expect(first).toBeInViewport({ ratio: 0.98 })
  await page.keyboard.press('Enter')
  await expect(first).toHaveAttribute('aria-current', 'page')
  await expect(heart(page)).toHaveAttribute('aria-pressed', 'true')
  await page.goBack()
  await expect(tab).toHaveAttribute('aria-current', 'page')
  await expect(tab).toBeInViewport({ ratio: 0.98 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
})
