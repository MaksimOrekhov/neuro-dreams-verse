import { expect, type Page } from '@playwright/test'

export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
export const seed = async (page: Page, data: Record<string, unknown>) => {
  // Seed once, so reload and the other page use the actual persisted state.
  await page.goto('./logo.svg')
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

import { artworks } from '../src/catalog'
import { results, defaults } from '../src/filters'

export function afterMoonveil(steps = 1) {
  const order = results(artworks, 'All', defaults())
  return order[(order.findIndex((w) => w.id === 0) + steps) % order.length]
}
