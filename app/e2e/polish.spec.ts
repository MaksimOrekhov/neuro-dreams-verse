import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import sharp from 'sharp'
import { button, ready, seed } from './helpers'
import type { Edition } from '../src/content/live'
import { publicCatalog } from '../src/content/publicCatalog'
import editions from '../src/content/published.json' with { type: 'json' }

const catalog = publicCatalog(editions as Edition[])
const release =
  catalog.releases.find((r) => r.slug === 'steel-flame-and-sunlight') ?? catalog.releases.at(-1)!
const works = catalog.works.filter((w) => release.members.includes(w.id))
const sizes = [
  [320, 568],
  [390, 844],
  [430, 932],
  [768, 1024],
  [800, 900],
  [1024, 768],
  [1280, 800],
  [1440, 900],
  [1920, 1080],
  [844, 390],
]

async function bounds(page: Page) {
  await ready(page)
  expect(
    await page.evaluate(() => {
      const doc = document.documentElement
      const issues: string[] = []
      if (doc.scrollWidth > doc.clientWidth)
        issues.push('document ' + doc.scrollWidth + ' > ' + doc.clientWidth)
      for (const el of document.querySelectorAll(
        '.posters a,.feature,.heading,.toolbar,.grid article,.cover,.tabs,.request-log button,dialog[open]',
      )) {
        const box = el.getBoundingClientRect()
        const parent = el.parentElement!.getBoundingClientRect()
        if (
          box.left < -0.5 ||
          box.right > doc.clientWidth + 0.5 ||
          (el.matches('.posters a') &&
            (box.left < parent.left - 0.5 || box.right > parent.right + 0.5))
        )
          issues.push(el.className + ' ' + box.left + '..' + box.right)
      }
      for (const group of [
        '.feature a,.feature button,.feature-title',
        '.toolbar .trigger,.choice,.heading button',
        '.grid.dense .favorite,.grid.dense a,.grid.dense button.tile',
        '#sections a',
        '.tabs button',
      ]) {
        const rects = [...document.querySelectorAll(group)]
          .map((el) => el.getBoundingClientRect())
          .filter((r) => r.width)
        for (const [i, r] of rects.entries())
          if (
            rects
              .slice(i + 1)
              .some(
                (b) =>
                  Math.min(b.right, r.right) - Math.max(b.left, r.left) > 0.5 &&
                  Math.min(b.bottom, r.bottom) - Math.max(b.top, r.top) > 0.5,
              )
          )
            issues.push('overlap ' + group)
      }
      return issues
    }),
    page.url(),
  ).toEqual([])
}

for (const [width, height] of sizes) {
  test('combined catalog resize ' + width + ' @critical', async ({ page }) => {
    await page.goto('./#/home')
    await ready(page)
    await page.setViewportSize({ width, height })
    await expect(page.locator('.posters a').nth(1)).toBeVisible()
    await bounds(page)
    await page.locator('#sections [href="#/wallpapers"]').click()
    await expect(page.locator('.filters')).toBeVisible()
    await bounds(page)
    await button(page, 'Compact grid').click()
    await bounds(page)
    await page.locator('#sections [href="#/collections"]').click()
    await expect(page.locator('.volumes a').nth(1)).toBeVisible()
    await bounds(page)
  })
}

test.describe('public build', () => {
  test.use({ baseURL: 'http://127.0.0.1:4189/neuro-dreams-verse/' })
  for (const [width, height] of sizes) {
    test('gallery ' + width + ' @critical', async ({ page }) => {
      test.setTimeout(60000)
      await page.setViewportSize({ width, height })
      await page.goto('./#/home')
      await bounds(page)
      const labels = await page
        .locator('.releases .tile small')
        .evaluateAll((elements) =>
          elements.map(
            (el) =>
              el.getBoundingClientRect().top - el.closest('article')!.getBoundingClientRect().top,
          ),
        )
      expect(Math.max(...labels) - Math.min(...labels)).toBeLessThan(1)
      if (width >= 1200) {
        await button(page, 'Collapse sidebar').click()
        await expect(page.locator('.rail')).toHaveClass(/compact/)
        await bounds(page)
        await button(page, 'Expand sidebar').click()
        await bounds(page)
      }
      await page.locator('#sections [href="#/wallpapers"]').click()
      await expect(page.locator('.toolbar')).toBeVisible()
      await bounds(page)
      if (width < 800) await button(page, 'Search').click()
      await page.getByRole('searchbox').fill(works[0].title)
      await expect(page.locator('.grid article')).toHaveCount(1)
      await bounds(page)
      await button(page, 'Clear search').click()
      if (width < 800) await button(page, 'Close search').click()
      await expect(page.locator('.grid article')).toHaveCount(catalog.works.length)
      await button(page, 'Compact grid').click()
      await expect(page.locator('.dense')).toBeVisible()
      await bounds(page)
      await button(page, 'Compact grid').click()
      await button(page, 'Filters').click()
      await expect(page.locator('.fields')).toBeVisible()
      const green = catalog.works.filter((w) => w.palette.includes('Green')).length
      await expect(button(page, 'Green')).toHaveAccessibleDescription(
        green === 1 ? '1 matching wallpaper' : green + ' matching wallpapers',
      )
      await bounds(page)
      if (width < 800) await page.keyboard.press('Escape')
      else await button(page, 'Filters').click()
      await expect(page.locator('.fields')).toBeHidden()
      await bounds(page)
      for (const path of [
        'collections',
        'collections/' + release.slug,
        'favorites',
        'favorites?view=recent',
        'favorites?view=downloads',
      ]) {
        await page.goto('./#/' + path)
        await bounds(page)
      }
      for (const work of catalog.works) {
        await page.goto('./#/wallpapers?art=' + work.slug)
        await expect(page.locator('dialog h2')).toHaveText(work.title)
        await expect(page.locator('dialog .primary')).toBeEnabled()
        await bounds(page)
        await button(page, 'Close preview').click()
        await expect(page.locator('dialog')).toHaveCount(0)
      }
    })
  }

  test('public pages pass axe at phone and desktop sizes @critical', async ({ page }) => {
    test.setTimeout(90000)
    for (const width of [320, 1440]) {
      await page.setViewportSize({ width, height: width === 320 ? 568 : 900 })
      for (const path of [
        'home',
        'wallpapers',
        'collections',
        'collections/' + release.slug,
        'favorites',
        'favorites?view=recent',
        'favorites?view=downloads',
      ]) {
        await page.goto('./#/' + path)
        await bounds(page)
        const report = await new AxeBuilder({ page }).analyze()
        expect
          .soft(
            report.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
            path + ' ' + width,
          )
          .toEqual([])
      }
    }
  })

  test('every filter clears footer on keyboard and touch targets @critical', async ({ page }) => {
    test.setTimeout(60000)
    await page.setViewportSize({ width: 320, height: 568 })
    await page.goto('./#/wallpapers')
    await button(page, 'Filters').click()
    const region = page.getByRole('region', { name: 'Filter options' })
    await region.focus()
    for (const chip of await region.getByRole('button').all()) {
      await page.keyboard.press('Tab')
      await expect(chip).toBeFocused()
      await expect
        .poll(() =>
          chip.evaluate((el) => {
            const r = el.getBoundingClientRect()
            const area = el.closest('.options')!.getBoundingClientRect()
            return (
              r.y >= area.top - 0.5 &&
              r.bottom <= area.bottom + 0.5 &&
              area.bottom <= document.querySelector('.bottom')!.getBoundingClientRect().top &&
              el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
            )
          }),
        )
        .toBe(true)
      await page.keyboard.press('Space')
      await expect(chip).toHaveAttribute('aria-pressed', 'true')
      await chip.click()
      await expect(chip).toHaveAttribute('aria-pressed', 'false')
    }
    await button(page, 'Reset').click()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await page.getByRole('button', { name: /Show .* results?/ }).click()
    await expect(button(page, 'Filters')).toBeFocused()
  })

  test('animated hero controls remain anchored @critical', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.goto('./#/home')
    await ready(page)
    for (const width of [320, 800, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await button(page, 'Next wallpaper').focus()
      await bounds(page)
      // Check the breakpoint immediately, then isolate carousel motion from desktop rail expansion.
      await page.locator('.rail').evaluate(async (el) => {
        await Promise.all(el.getAnimations().map((a) => a.finished))
      })
      await bounds(page)
      const positions = () =>
        page.locator('.feature button,.feature .eyebrow').evaluateAll((els) =>
          els.map((el) => {
            const r = el.getBoundingClientRect()
            return [r.x, r.y]
          }),
        )
      const start = await positions()
      const tints = new Set()
      const title = () => page.locator('.feature h1 span').last().innerText()
      for (let i = 0; i < catalog.home.featured.length; i++) {
        const tint = () =>
          page.locator('.stage').evaluate((el) => el.style.getPropertyValue('--ambient'))
        const current = await tint()
        expect(current).toMatch(/^#[\da-f]{6}$/i)
        for (const channel of [1, 3, 5])
          expect(parseInt(current.slice(channel, channel + 2), 16)).toBeLessThanOrEqual(112)
        const previous = await title()
        tints.add(current)
        await page.keyboard.press('ArrowRight')
        await expect.poll(title).not.toBe(previous)
        for (let frame = 0; frame < 3; frame++) {
          await page.evaluate(() => new Promise(requestAnimationFrame))
          expect(await positions()).toEqual(start)
        }
        await bounds(page)
      }
      if (catalog.releases.length === 1) expect(tints.size).toBe(works.length)
    }
  })

  test('downloadable JPEG for each published portrait @critical', async ({ page }) => {
    test.setTimeout(60000)
    for (const work of works) {
      await page.goto('./#/wallpapers?art=' + work.slug)
      const action = page.locator('dialog .primary')
      await expect(page.locator('dialog h2')).toHaveText(work.title)
      await expect(action).toBeEnabled()
      const [file] = await Promise.all([page.waitForEvent('download'), action.click()])
      const jpeg = sharp(await file.path())
      const { width, height, format } = await jpeg.metadata()
      expect(format).toBe('jpeg')
      await expect(action).toContainText(width + ' × ' + height)
      await jpeg.raw().toBuffer()
    }
  })

  test('withdrawn history, undo and folder navigation @critical', async ({ page }) => {
    const requests = [1, 2].map((time) => ({ id: 0, format: 'JPG', width: 200, height: 300, time }))
    const other = {
      saved: [works[0].id],
      recent: [works[0].id],
      collections: [release.id],
      folders: [{ id: 'desk', name: 'Portraits', ids: [works[0].id] }],
    }
    await seed(page, { requests, ...other })
    await page.goto('./#/favorites?view=downloads')
    await expect(page.locator('.count')).toHaveText('2')
    await expect(page.locator('.empty')).toContainText('2 unavailable requests')
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await button(page, 'Clear history').click()
    await expect(page.locator('.empty')).toContainText('No downloads yet')
    await button(page, 'Undo').click()
    await page.reload()
    await expect(page.locator('.empty')).toContainText('2 unavailable requests')
    for (const [key, value] of Object.entries({ requests, ...other }))
      expect(await page.evaluate((k) => JSON.parse(localStorage['ndv.' + k]), key)).toEqual(value)
    await button(page, 'Saved').click()
    await button(page, 'New folder').click()
    await page.getByLabel('Folder name').fill('Light')
    await button(page, 'Create').click()
    await expect(page.locator('.empty')).toContainText('This folder is empty')
    await page.getByRole('button', { name: /Portraits 1/ }).click()
    await expect(page.locator('.grid .tile')).toHaveCount(1)
  })
})
