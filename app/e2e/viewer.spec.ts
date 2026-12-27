import { jpg, webp, crop, photo, cropPixels, chooseRatio } from './previewHelpers'
import { afterMoonveil } from './helpers'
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
  await expect(photo(page)).toBeVisible()
  await expect(jpg(page)).toContainText('285 × 617')
  const pixels = () => cropPixels(page)
  const original = await pixels()
  await button(page, 'Clean').click()
  expect(await pixels()).toBe(original)
  await crop(page).focus()
  await page.keyboard.press('ArrowRight')
  expect(await pixels()).not.toBe(original)
  await page.keyboard.press('+')
  await expect(page.locator('output')).toHaveText('110%')
  await button(page, 'Reset crop').click()
  await expect(page.locator('output')).toHaveText('100%')
  expect(await pixels()).toBe(original)
  await chooseRatio(page, 16)
  await expect(jpg(page)).toContainText('347 × 617')
  expect(await dimensions(page, jpg(page))).toEqual({
    name: 'Moonveil.jpg',
    image: [347, 617],
  })
  expect(await dimensions(page, webp(page))).toEqual({
    name: 'Moonveil.webp',
    image: [617, 617],
  })
  await page.goto('./#/favorites?view=downloads&theme=gothic')
  await expect(page.locator('.request-log article')).toHaveCount(2)
  await expect(page.locator('.request-log article p')).toHaveText([
    'WebP · 617 × 617',
    'JPG · 347 × 617',
  ])
  await expect(page.locator('.library .empty')).toHaveCount(0)
})

test('an image failure clears stale pixels and retry restores export @critical', async ({
  page,
}) => {
  for (const role of ['thumb', 'preview'] as const)
    await page.route('**/' + afterMoonveil().variants[role].url.slice(2), (route) => route.abort())
  await page.goto('./#/wallpapers?art=moonveil')
  await expect(photo(page)).toBeVisible()
  await expect(jpg(page)).toContainText('285 × 617')
  await button(page, 'Next artwork').click()
  await expect(crop(page).getByRole('alert')).toBeVisible()
  await expect(photo(page)).toHaveCount(0)
  await expect(jpg(page)).toBeDisabled()
  await button(page, 'Retry').click()
  const size = afterMoonveil().size
  await expect(photo(page)).toBeVisible()
  await expect(jpg(page)).toContainText(
    Math.round(Math.min(size.width, (size.height * 9) / 19.5)) +
      ' × ' +
      Math.round(Math.min(size.height, (size.width * 19.5) / 9)),
  )
  await expect(jpg(page)).toBeEnabled()
})

test('loading state shows both pixel counts before the image is ready', async ({ page }) => {
  let resolve!: () => void
  const gate = new Promise<void>((done) => (resolve = done))
  await page.route('**/art0-v1-preview.webp', async (route) => {
    await gate
    await route.continue()
  })
  await page.goto('./#/preview/moonveil', { waitUntil: 'domcontentloaded' })
  try {
    await expect(crop(page)).toHaveAttribute('aria-busy', 'true')
    await expect(jpg(page)).toBeDisabled()
    await expect(jpg(page)).toContainText('285 × 617')
    await expect(webp(page)).toContainText('617 × 617')
  } finally {
    resolve()
  }
  await expect(jpg(page)).toBeEnabled()
})

test('custom size, model search, foldable screen and reset persist across reload @critical', async ({
  page,
}) => {
  await page.goto('./#/preview/holly-archer')
  const trigger = page.locator('[data-act=device]')
  await trigger.click()
  await page.getByPlaceholder('Search devices').fill('fold7')
  await expect(page.getByRole('option')).toHaveCount(2)
  await page.locator('[data-value=samsung-galaxy-z-fold7-inner]').click()
  await expect(trigger).toContainText('Inner')
  await page.reload()
  await expect(trigger).toContainText('Inner')
  await trigger.click()
  await page.locator('[data-act=custom-device]').click()
  const apply = page.locator('[data-act=apply-device]')
  await page.locator('input[name=width]').fill('10')
  await expect(apply).toBeDisabled()
  await page.locator('input[name=height]').fill('1280')
  await page.locator('input[name=width]').fill('720')
  await apply.click()
  await expect(jpg(page)).toContainText('720 × 1280')
  await page.reload()
  await expect(jpg(page)).toContainText('720 × 1280')
  await expect(trigger).toContainText('Custom')
  expect(await dimensions(page, jpg(page))).toEqual({
    name: 'Holly Archer.jpg',
    image: [720, 1280],
  })
  await trigger.click()
  await page.locator('[data-act=reset-device]').click()
  await expect(page.locator('.editor')).toHaveAttribute('data-device', 'auto')
  await expect(jpg(page)).toContainText('1004 × 2176')
})

test('manual clock position and crop edits stay with their own artwork and reset to the top', async ({
  page,
}) => {
  await page.goto('./#/preview/holly-archer')
  const clock = crop(page).locator('.clock')
  await expect(clock).toBeVisible()
  const initial = (await clock.boundingBox())!
  const rect = (await crop(page).boundingBox())!
  expect(initial.y + initial.height).toBeLessThan(rect.y + rect.height * 0.2)
  await page.mouse.move(initial.x + initial.width * 0.5, initial.y + initial.height * 0.5)
  await page.mouse.down()
  await page.mouse.move(initial.x + initial.width * 0.5, rect.y + rect.height * 0.7, { steps: 5 })
  await page.mouse.up()
  await expect(button(page, 'Clock to top')).toBeVisible()
  await page.getByRole('slider', { name: 'Zoom' }).fill('140')
  await button(page, 'Next artwork').click()
  await expect(page.locator('.editor h1')).not.toHaveText('Holly Archer')
  await expect(button(page, 'Lower clock')).toBeVisible()
  await expect(page.locator('output')).toHaveText('100%')
  await button(page, 'Previous artwork').click()
  await expect(page.locator('.editor h1')).toHaveText('Holly Archer')
  await expect(button(page, 'Clock to top')).toBeVisible()
  await expect(page.locator('output')).toHaveText('140%')
  await button(page, 'Reset crop').click()
  await expect(page.locator('output')).toHaveText('100%')
  await expect(button(page, 'Lower clock')).toBeVisible()
  await expect(clock).toBeVisible()
  expect((await clock.boundingBox())!.y).toBeCloseTo(initial.y, 0)
})

test.describe('my device recommendation', () => {
  test.use({ hasTouch: true, deviceScaleFactor: 3, screen: { width: 390, height: 844 } })
  test('shows an estimate without claiming a particular model or upscaling', async ({ page }) => {
    await page.goto('./#/preview/holly-archer')
    await expect(page.locator('[data-act=device]')).toContainText('My device')
    await expect(page.locator('.device-row .caption')).toContainText('Estimated 1170 × 2532')
    await expect(jpg(page)).toContainText(Math.round((2176 * 390) / 844) + ' × 2176')
  })
})
