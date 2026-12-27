import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { button, ready, seed } from './helpers'

async function scan(page: Page, label: string) {
  const report = await new AxeBuilder({ page }).analyze()
  expect
    .soft(
      report.violations.map((v) => ({
        id: v.id,
        help: v.help,
        nodes: v.nodes.map((n) => [n.target, n.failureSummary]),
      })),
      label,
    )
    .toEqual([])
}

test('axe design system and demo dialog', async ({ page }) => {
  await page.goto('./design-system/')
  await ready(page)
  await scan(page, 'design system')
  await button(page, 'View artwork').click()
  await expect(page.locator('dialog')).toBeVisible()
  await scan(page, 'demo preview')
})

for (const width of [390, 1366]) {
  test('axe pages and preview ' + width, async ({ page }) => {
    test.setTimeout(60000)
    await page.setViewportSize({ width, height: 844 })
    await seed(page, { saved: [0, 1] })
    for (const path of [
      'home',
      'wallpapers',
      'collections',
      'collections/gothic',
      'favorites',
      'work/moonveil',
      'missing-page',
      'wallpapers?art=moonveil',
    ]) {
      await page.goto('./#/' + path)
      await ready(page)
      await scan(page, path)
    }
  })
}
test('axe mobile filter panel, multi-select and folder dialog', async ({ page }) => {
  await seed(page, { saved: [0, 1] })
  await page.goto('./#/wallpapers')
  await button(page, 'Filters').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await scan(page, 'filters')
  await button(page, 'Close filters').click()
  await page.goto('./#/favorites')
  await button(page, 'Select').click()
  await button(page, 'Select all').click()
  await scan(page, 'selection')
  await button(page, 'Add to folder').click()
  await expect(page.getByRole('textbox', { name: 'Folder name' })).toBeVisible()
  await scan(page, 'folder')
})
