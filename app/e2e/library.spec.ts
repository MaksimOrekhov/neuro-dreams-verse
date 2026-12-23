import { test, expect } from '@playwright/test'
import { button, seed } from './helpers'

const folder = { id: 'f', name: 'Portraits', ids: [0] }
for (const operation of ['unfile', 'delete']) {
  test(
    'Undo ' + operation + ' respects a newer favorite in a second tab @critical',
    async ({ page, context }) => {
      await seed(page, { saved: [0], folders: [folder] })
      await page.goto('./#/favorites?view=f')
      const other = await context.newPage()
      await other.goto('./#/wallpapers')
      const save = button(other, 'Save Moonveil')
      await expect(save).toHaveAttribute('aria-pressed', 'true')
      if (operation === 'unfile') {
        await button(page, 'Select').click()
        await button(page, 'Select Celestial Moonveil').click()
        await button(page, 'Unfile').click()
      } else {
        await button(page, 'Delete folder and keep favorites').click()
      }
      const undo = button(page, 'Undo')
      await expect(undo).toBeVisible()
      await save.click()
      await expect(save).toHaveAttribute('aria-pressed', 'false')
      await save.click()
      await expect(save).toHaveAttribute('aria-pressed', 'true')
      await undo.click()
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

test('re-saving the same favorite in another tab invalidates Undo', async ({ page, context }) => {
  const other = await context.newPage()
  for (const tab of [page, other]) await tab.goto('./#/wallpapers')
  const a = button(page, 'Save Moonveil')
  const b = button(other, 'Save Moonveil')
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
  await page.getByLabel('Folder name').fill('Portraits')
  await button(page, 'Create').click()
  await expect(page).toHaveURL(/view=/)
  await page.reload()
  await expect(page.locator('.grid article')).toHaveCount(2)
  await button(page, 'Delete folder and keep favorites').click()
  await button(page, 'Undo').click()
  await expect(page.locator('.folders')).toContainText('Portraits')
  await button(page, 'Select').click()
  await button(page, 'Select all').click()
  await button(page, 'Remove').click()
  await expect(page.locator('.grid article')).toHaveCount(0)
  await button(page, 'Undo').click()
  await expect(page.locator('.grid article')).toHaveCount(2)
})

test('damaged storage recovers without clearing unrelated data @critical', async ({ page }) => {
  await seed(page, { saved: {}, folders: {}, dense: true, unrelated: 'intact' })
  await page.goto('./#/wallpapers')
  await expect(page.locator('.storage-note')).toContainText('repaired')
  await button(page, 'Save Moonveil').click()
  await page.reload()
  await expect(button(page, 'Save Moonveil')).toHaveAttribute('aria-pressed', 'true')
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
  await page.goto('./#/wallpapers')
  const save = button(page, 'Save Moonveil')
  await save.click()
  await expect(save).toHaveAttribute('aria-pressed', 'true')
  await button(page, 'Undo').click()
  await expect(save).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('.storage-note')).toHaveCount(1)
})
