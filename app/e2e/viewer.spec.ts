import { test, expect, type Locator, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { button } from './helpers'

async function dimensions(page: Page, action: Locator) {
  const [file] = await Promise.all([page.waitForEvent('download'), action.click()])
  const bytes = await readFile(await file.path())
  const image = await page.evaluate(
    async (base64) => {
      const img = new Image()
      img.src = 'data:image/' + base64.type + ';base64,' + base64.data
      await img.decode()
      return [img.naturalWidth, img.naturalHeight]
    },
    {
      data: bytes.toString('base64'),
      type: file.suggestedFilename().endsWith('.jpg') ? 'jpeg' : 'webp',
    },
  )
  return { name: file.suggestedFilename(), image }
}

test('cropping, zoom, reset and decoded JPG and WebP downloads', async ({ page }) => {
  await page.goto('./#/wallpapers?art=moonveil')
  const canvas = page.locator('dialog canvas')
  await expect(canvas).toHaveAttribute('width', /^[1-9]\d*$/)
  await expect(page.locator('dialog .primary')).toContainText('285 × 617')
  const pixels = () => canvas.evaluate((el) => (el as HTMLCanvasElement).toDataURL())
  const original = await pixels()
  await button(page, 'Clean').click()
  expect(await pixels()).toBe(original)
  await canvas.focus()
  await page.keyboard.press('ArrowRight')
  expect(await pixels()).not.toBe(original)
  await page.keyboard.press('+')
  await expect(page.locator('output')).toHaveText('110%')
  await button(page, 'Reset position and zoom').click()
  await expect(page.locator('output')).toHaveText('100%')
  expect(await pixels()).toBe(original)
  await button(page, '9:16').click()
  await expect(page.locator('dialog .primary')).toContainText('347 × 617')
  expect(await dimensions(page, page.locator('dialog .primary'))).toEqual({
    name: 'Moonveil.jpg',
    image: [347, 617],
  })
  expect(await dimensions(page, page.locator('dialog a[download]'))).toEqual({
    name: 'Moonveil.webp',
    image: [617, 617],
  })
  await page.goto('./#/favorites?view=downloads&theme=gothic')
  await expect(page.locator('.request-log button')).toHaveCount(2)
  await expect(page.locator('.count')).toHaveText('2')
  await expect(page.locator('.empty')).toHaveCount(0)
})

test('an image failure clears stale pixels and retry restores export @critical', async ({
  page,
}) => {
  await page.route('**/art7-v1-preview.webp', (route) => route.abort())
  await page.goto('./#/wallpapers?art=moonveil')
  const canvas = page.locator('dialog canvas')
  await expect(canvas).toHaveAttribute('width', /^[1-9]\d*$/)
  await expect(page.locator('dialog .primary')).toContainText('285 × 617')
  await button(page, 'Next wallpaper').click()
  await expect(canvas).toHaveAttribute('width', '0')
  await expect(page.locator('dialog .primary')).toBeDisabled()
  await button(page, 'Retry').click()
  await expect(canvas).toHaveAttribute('width', /^[1-9]\d*$/)
  await expect(page.locator('dialog .primary')).toContainText('285 × 617')
  await expect(page.locator('dialog .primary')).toBeEnabled()
})
