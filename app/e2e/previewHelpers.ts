import { expect, type Page } from '@playwright/test'

export const jpg = (page: Page) => page.locator('.editor [data-act=jpg]')
export const webp = (page: Page) => page.locator('.editor [data-act=webp]')
export const crop = (page: Page) => page.locator('.editor [data-crop]')
export const photo = (page: Page) => crop(page).locator('img.current')
export async function chooseRatio(page: Page, height: number) {
  await page.locator('[data-act=device]').click()
  await page.locator('[data-act=device-ratios]').click()
  await page.locator('[role=option][data-value="ratio-' + height + '"]').click()
  await expect(page.locator('.editor')).toHaveAttribute('data-device', 'ratio-' + height)
  await expect(page.locator('.moon-popup')).toHaveCount(0)
}

// Read only the pixels covered by the frame, independently of editor state.
export const cropPixels = (page: Page) =>
  photo(page).evaluate((image: HTMLImageElement) => {
    const src = image.getBoundingClientRect()
    const frame = image.closest('[data-crop]')!.getBoundingClientRect()
    const canvas = document.createElement('canvas')
    canvas.width = 160
    canvas.height = 320
    const ctx = canvas.getContext('2d')!
    ctx.scale(canvas.width / frame.width, canvas.height / frame.height)
    ctx.drawImage(image, src.x - frame.x, src.y - frame.y, src.width, src.height)
    return canvas.toDataURL()
  })
