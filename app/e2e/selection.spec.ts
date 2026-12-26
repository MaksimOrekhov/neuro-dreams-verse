import { expect, test, type Page } from '@playwright/test'
import { button, ready, seed } from './helpers'
import { live } from '../src/content/live'

const names = ['Moonveil', 'Crimson Rose', 'The Crystal Blade', 'Under the Green Canopy']
const saved = names.map((title) => live.works.find((work) => work.title === title)!.id)

async function geometry(page: Page, count: number, selected: number) {
  const marks = page.locator('.grid .mark')
  await expect(marks).toHaveCount(count)
  await expect(marks.locator('svg')).toHaveCount(selected)
  const boxes = await marks.evaluateAll((elements) =>
    elements.map((mark) => {
      const r = mark.getBoundingClientRect()
      const svg = mark.querySelector('svg')?.getBoundingClientRect()
      const tile = mark.closest('button')!.getBoundingClientRect()
      return {
        width: r.width,
        height: r.height,
        radius: getComputedStyle(mark).borderRadius,
        dx: svg ? svg.x + svg.width / 2 - r.x - r.width / 2 : null,
        dy: svg ? svg.y + svg.height / 2 - r.y - r.height / 2 : null,
        position: [r.x, r.y, tile.x, tile.y, tile.width, tile.height],
      }
    }),
  )
  for (const box of boxes) {
    expect(box.width).toBe(box.height)
    expect([box.width, box.height, box.radius]).toEqual([28, 28, '50%'])
    if (box.dx !== null && box.dy !== null) {
      expect(Math.abs(box.dx)).toBeLessThanOrEqual(1)
      expect(Math.abs(box.dy)).toBeLessThanOrEqual(1)
    }
  }
  return boxes.map((box) => box.position)
}

async function selectAll(page: Page, count: number) {
  await button(page, 'Select').click()
  const initial = await geometry(page, count, 0)
  await page.locator('.grid .tile').first().click()
  expect(await geometry(page, count, 1)).toEqual(initial)
  if (count > 1) {
    await button(page, 'Select all').click()
    expect(await geometry(page, count, count)).toEqual(initial)
  }
  await button(page, 'Deselect all').click()
  expect(await geometry(page, count, 0)).toEqual(initial)
}

for (const width of [320, 390, 430, 768, 800, 1024, 1440, 1920]) {
  test(
    'Favorites selection geometry and batch filing at ' + width + ' @critical',
    async ({ page }) => {
      test.setTimeout(60000)
      await page.setViewportSize({ width, height: 1000 })
      await seed(page, { saved, folders: [{ id: 'desk', name: 'Portraits', ids: [saved[0]] }] })
      await page.goto('./#/favorites?view=desk')
      await ready(page)
      await selectAll(page, 1)
      await button(page, 'Cancel').click()
      await button(page, 'All saved').click()
      await ready(page)
      await selectAll(page, saved.length)
      await button(page, 'Select all').click()
      await button(page, 'Add to folder').click()
      await page.locator('.targets button').filter({ hasText: 'Portraits' }).click()
      await page.locator('.folders button').filter({ hasText: 'Portraits' }).click()
      await expect(page).toHaveURL(/view=desk/)
      await page.reload()
      await ready(page)
      for (const scope of ['desk', 'saved']) {
        if (scope === 'saved') await button(page, 'All saved').click()
        await expect(page.locator('.tile-title')).toHaveCount(saved.length)
        const titles = page.locator('.grid .tile-title')
        expect((await titles.allTextContents()).map((s) => s.trim()).sort()).toEqual(
          [...names].sort(),
        )
        const metrics = await titles.evaluateAll((els) =>
          els.map((el) => {
            const tile = el.closest('button')!.getBoundingClientRect()
            const label = el.previousElementSibling!.getBoundingClientRect()
            const range = document.createRange()
            range.selectNodeContents(el)
            return {
              offset: label.y - tile.y,
              lines: range.getClientRects().length,
              fits:
                el.scrollWidth <= el.clientWidth + 1 &&
                el.getBoundingClientRect().bottom <= tile.bottom + 1,
            }
          }),
        )
        expect(metrics.every((m) => m.fits)).toBe(true)
        expect(
          Math.max(...metrics.map((m) => m.offset)) - Math.min(...metrics.map((m) => m.offset)),
        ).toBeLessThan(1)
        if (width <= 430) expect(metrics.some((m) => m.lines > 1)).toBe(true)
        await selectAll(page, saved.length)
        await button(page, 'Compact grid').click()
        await expect(titles.first()).toBeHidden()
        await button(page, 'Cancel').click()
        await selectAll(page, saved.length)
        await button(page, 'Cancel').click()
        await button(page, 'Compact grid').click()
      }
    },
  )
}
