import { readFile } from 'node:fs/promises'
import { expect, type Page } from '@playwright/test'

export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
export function requestGate() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
export const seed = async (page: Page, data: Record<string, unknown>) => {
  // Seed once, so reload and the other page use the actual persisted state.
  await page.goto('./brand/favicon.svg')
  await page.evaluate((values) => {
    for (const [key, value] of Object.entries(values))
      localStorage.setItem('ndv.' + key, JSON.stringify(value))
  }, data)
}
export async function ready(page: Page) {
  await expect(page.locator('h1')).toBeVisible()
  await page.evaluate(async () => {
    await document.fonts.ready
    await Promise.all(
      [...document.images].map((image) => {
        image.loading = 'eager'
        return image.decode()
      }),
    )
  })
}

import { artworks } from '../src/staticCatalog'
import { results, defaults } from '../src/filters'

export function afterMoonveil(steps = 1) {
  const order = results(artworks, 'All', defaults())
  return order[(order.findIndex((w) => w.id === 0) + steps) % order.length]
}
export async function verifyOriginal(
  page: Page,
  name: string,
  path: string,
  action = page.locator('dialog a[download]'),
) {
  const saved = Promise.race([
    page.waitForEvent('download').then(async (file) => {
      expect(file.suggestedFilename()).toBe(name + '.webp')
      return readFile(await file.path())
    }),
    // Windows Firefox can open the saved WebP in a local tab.
    page.waitForEvent('popup').then(async (tab) => {
      await tab.waitForURL(
        (url) =>
          url.protocol === 'file:' &&
          new RegExp('^' + name + '(-[0-9]+)?[.]webp$').test(
            decodeURIComponent(url.pathname.split('/').at(-1)!),
          ),
      )
      const bytes = await readFile(new URL(tab.url()))
      await tab.close()
      await page.bringToFront()
      return bytes
    }),
  ])
  await action.click()
  expect((await saved).equals(await readFile(path))).toBe(true)
}

// Exercise the actual pager. Wait for a new card after each click so a
// stalled pager fails at the offending batch instead of spinning.
export async function expandGallery(page: Page) {
  // A hash navigation can leave Home grids attached while the Gallery chunk loads.
  await expect(page.getByRole('heading', { level: 1, name: 'Gallery', exact: true })).toBeVisible()
  const cards = page.locator('.grid article[data-work]')
  await expect(cards.first()).toBeAttached()
  const more = button(page, 'Show more')
  while (await more.isVisible()) {
    const count = await cards.count()
    await more.click()
    await expect(cards.nth(count)).toBeAttached()
  }
}

export async function checkGallery(page: Page, works: readonly { id: number }[]) {
  const cards = page.locator('.grid article[data-work]')
  await expect(cards).toHaveCount(Math.min(48, works.length))
  if (works.length > 48) await expect(button(page, 'Show more')).toBeVisible()
  if (works.length) await expandGallery(page)
  await expect(cards.locator('.target')).toHaveCount(works.length)
  const ids = await cards.evaluateAll((nodes) =>
    nodes.map((n) => Number(n.getAttribute('data-work'))),
  )
  expect(ids.sort((a, b) => a - b)).toEqual(works.map((w) => w.id).sort((a, b) => a - b))
}
