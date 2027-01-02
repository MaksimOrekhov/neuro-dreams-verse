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
