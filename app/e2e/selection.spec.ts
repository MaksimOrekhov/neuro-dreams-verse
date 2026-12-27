import { expect, test, type Page } from '@playwright/test'
import { button, ready, seed } from './helpers'
import { live } from '../src/content/live'

const names = ['Moonveil', 'Crimson Rose', 'The Crystal Blade', 'Under the Green Canopy']
const saved = names.map((title) => live.works.find((work) => work.title === title)!.id)

for (const [width, deviceScaleFactor] of [
  [390, 3],
  [1920, 1.5],
]) {
  test.describe('Home at ' + width + ' and DPR ' + deviceScaleFactor, () => {
    test.use({ viewport: { width, height: width < 500 ? 844 : 1080 }, deviceScaleFactor })
    test('Explore and Recently viewed use enough source pixels for each card @critical', async ({
      page,
    }) => {
      await seed(page, { recent: saved })
      await page.goto('./#/home')
      for (const name of ['Explore the gallery', 'Recently viewed']) {
        const row = page
          .locator('.further section')
          .filter({ has: page.getByRole('heading', { name, exact: true }) })
        await row.scrollIntoViewIfNeeded()
        const images = row.locator('.grid img')
        await expect(images).toHaveCount(4)
        await expect
          .poll(() =>
            images.evaluateAll((elements) =>
              elements.every((el) => {
                const image = el as HTMLImageElement
                const enough = (side: 'width' | 'height', actual: number, rendered: number) =>
                  actual >=
                  Math.min(
                    Number(image.getAttribute(side)),
                    Math.floor(rendered * devicePixelRatio),
                  )
                return (
                  image.complete &&
                  enough('width', image.naturalWidth, image.clientWidth) &&
                  enough('height', image.naturalHeight, image.clientHeight)
                )
              }),
            ),
          )
          .toBe(true)
      }
    })
  })
}

async function geometry(page: Page, count: number, selected: number) {
  const marks = page.locator('.grid .mark')
  await expect(marks).toHaveCount(count)
  await expect(marks.locator('svg')).toHaveCount(selected)
  const boxes = await marks.evaluateAll((elements) =>
    elements.map((mark) => {
      const r = mark.getBoundingClientRect()
      const svg = mark.querySelector('svg')?.getBoundingClientRect()
      const tile = mark.closest('article')!.getBoundingClientRect()
      return {
        width: r.width,
        height: r.height,
        radius: getComputedStyle(mark).borderRadius,
        dx: svg ? svg.x + svg.width / 2 - r.x - r.width / 2 : null,
        dy: svg ? svg.y + svg.height / 2 - r.y - r.height / 2 : null,
        // Focusing a long title can scroll it clear of the mobile dock.
        // Its position in the document must not shift on selection.
        position: [r.x, r.y + scrollY, tile.x, tile.y + scrollY, tile.width, tile.height],
      }
    }),
  )
  const diameter = page.viewportSize()!.width <= 740 ? 26 : 30
  for (const box of boxes) {
    expect(box.width).toBe(box.height)
    expect([box.width, box.height, box.radius]).toEqual([diameter, diameter, '50%'])
    if (box.dx !== null && box.dy !== null) {
      expect(Math.abs(box.dx)).toBeLessThanOrEqual(1)
      expect(Math.abs(box.dy)).toBeLessThanOrEqual(1)
    }
  }
  // Firefox reports slightly different subpixel remainders after scrolling.
  return boxes.map((box) => box.position.map((value) => value.toFixed(2)))
}

async function selectAll(page: Page, count: number) {
  await button(page, 'Select').click()
  const initial = await geometry(page, count, 0)
  await page.locator('.grid .target').first().click()
  await expect(page.locator('.grid .target[aria-pressed=true]')).toHaveCount(1)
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
      await page.locator('.parts [href="#/saved"]').click()
      await ready(page)
      await selectAll(page, saved.length)
      await button(page, 'Select all').click()
      await button(page, 'Add to folder').click()
      await page.getByRole('checkbox', { name: /Portraits/ }).check()
      await button(page, 'Save ' + saved.length + ' artworks').click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await page.locator('.parts [href="#/saved?view=folders"]').click()
      await page.locator('.folders a').filter({ hasText: 'Portraits' }).click()
      await expect(page).toHaveURL(/view=desk/)
      await page.reload()
      await ready(page)
      for (const scope of ['desk', 'saved']) {
        if (scope === 'saved') await page.locator('.parts [href="#/saved"]').click()
        await expect(page.locator('.grid .work-title')).toHaveCount(saved.length)
        const titles = page.locator('.grid .work-title .target')
        expect((await titles.allTextContents()).map((s) => s.trim()).sort()).toEqual(
          [...names].sort(),
        )
        const metrics = await titles.evaluateAll((els) =>
          els.map((el) => {
            const tile = el.closest('article')!.getBoundingClientRect()
            const label = el.getBoundingClientRect()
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
        const columns = () =>
          page
            .locator('.grid')
            .evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(' ').length)
        const normal = await columns()
        await button(page, 'Compact grid').click()
        await expect.poll(columns).toBeGreaterThan(normal)
        await expect(titles.first()).toBeVisible()
        await button(page, 'Cancel').click()
        await selectAll(page, saved.length)
        await button(page, 'Cancel').click()
        await button(page, 'Compact grid').click()
        await expect.poll(columns).toBe(normal)
      }
    },
  )
}
