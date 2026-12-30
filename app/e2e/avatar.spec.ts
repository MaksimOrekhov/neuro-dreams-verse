import { test, expect, type Page } from '@playwright/test'
import { compareAvatarPixels } from './avatarPixels'
import sharp from 'sharp'
import { publicCatalog } from '../src/content/publicCatalog'
import type { Edition } from '../src/content/live'
import editions from '../src/content/published.json' with { type: 'json' }

const start = './?avatar=true#/avatar/'
const pearl = 'pearl-orbit'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

test('Avatar Studio @critical is available on the public build and loads on demand', async ({
  page,
}) => {
  const base = 'http://127.0.0.1:4189/neuro-dreams-verse/'
  const chunks: string[] = []
  page.on('request', (req) => {
    if (req.url().includes('AvatarStudio')) chunks.push(req.url())
  })
  await page.goto(base + '#/work/' + pearl)
  const create = page.getByRole('link', { name: 'Create avatar', exact: true })
  await expect(create).toBeVisible()
  expect(chunks).toEqual([])
  await create.click()
  await expect(page.locator('#portrait')).toBeVisible()
  expect(chunks.length).toBeGreaterThan(0)
  await button(page, 'Preview').click()
  await button(page, '256 px').click()
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    button(page, 'Download PNG').click(),
  ])
  expect(await sharp(await file.path()).metadata()).toMatchObject({
    width: 256,
    height: 256,
    format: 'png',
  })
  await page.goto(base + '?avatar=false#/avatar/' + pearl)
  await expect(page.locator('#portrait')).toBeVisible()
})

test('Avatar Studio stays unavailable on the default regression fixture', async ({ page }) => {
  await page.goto('./#/work/' + pearl)
  await expect(page.locator('.world.on-work')).toBeVisible()
  await expect(page.locator('[data-act=avatar]')).toHaveCount(0)
  await page.goto('./#/avatar/' + pearl)
  await expect(page.locator('.world.on-missing')).toBeVisible()
})

test('Avatar Studio @critical keeps the mobile frame strip within both ends', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(start + 'a-pearl-at-dusk')
  await button(page, 'Frames').click()
  const strip = page.getByRole('group', { name: 'Frame style' })
  const previous = button(page, 'Previous frames')
  const next = button(page, 'Next frames')
  const range = page.locator('.pager span')
  await expect(range).toHaveText('1–4 / 9')
  await expect(previous).toBeDisabled()
  await next.click()
  await expect(range).toHaveText('5–8 / 9')
  await next.click()
  await expect(range).toHaveText('6–9 / 9')
  await expect(next).toBeDisabled()
  await expect(button(page, 'Laurel')).toBeInViewport()
  await previous.click()
  await expect(range).toHaveText('2–5 / 9')
  await previous.click()
  await expect(range).toHaveText('1–4 / 9')
  await expect(previous).toBeDisabled()
  await expect(button(page, 'Original')).toBeInViewport()

  // Simulate transient out-of-bounds readings during WebKit overscroll.
  for (const edge of [-1, 1]) {
    await strip.evaluate((element, direction) => {
      Object.defineProperty(element, 'scrollLeft', {
        configurable: true,
        value: direction * 23 * (element.clientWidth / 4),
      })
      try {
        element.dispatchEvent(new Event('scroll'))
      } finally {
        Reflect.deleteProperty(element, 'scrollLeft')
      }
    }, edge)
    await expect(range).toHaveText(edge < 0 ? '1–4 / 9' : '6–9 / 9')
    await expect(edge < 0 ? previous : next).toBeDisabled()
    await expect(button(page, edge < 0 ? 'Original' : 'Laurel')).toBeInViewport()
  }
})

test('Avatar Studio @critical uses the public Mobile catalogue and independent drafts', async ({
  page,
}) => {
  await page.goto(start + 'not-a-published-work?art=' + pearl)
  await expect(page.getByRole('heading', { name: 'Artwork unavailable' })).toBeVisible()
  await expect(page.locator('#portrait')).toHaveCount(0)
  await page.goto('./?avatar=true#/work/' + pearl)
  await page.locator('#work-avatar').click()
  const zoom = page.getByRole('slider', { name: 'Zoom' })
  const before = Number(await zoom.inputValue())
  await button(page, 'Zoom in').click()
  await page.locator('.source').click()
  const options = page.locator('.options button')
  await expect(options).toHaveCount(publicCatalog(editions as Edition[]).works.length)
  await options.filter({ hasNotText: 'Pearl Orbit' }).first().click()
  await expect(page.locator('.source')).not.toContainText('Pearl Orbit')
  await expect(button(page, 'Undo')).toBeDisabled()
  await page.locator('.source').click()
  await options.filter({ hasText: 'Pearl Orbit' }).click()
  await expect(page.locator('.source')).toContainText('Pearl Orbit')
  await expect(zoom).toHaveValue(String(before + 5))
  await button(page, 'Undo').click()
  await expect(zoom).toHaveValue(String(before))
  await page.goBack()
  await expect(page.locator('#work-avatar')).toBeFocused()
})

test('Avatar Studio @critical keeps the portrait fixed, fits without upscale and preserves premultiplied RGBA', async ({
  page,
}) => {
  await page.goto(start + pearl)
  const portrait = page.locator('#portrait')
  await expect(portrait).toBeVisible()
  const area = () =>
    page.locator('#portrait,.moon-panels,#avatar-preview').evaluateAll((nodes) =>
      nodes.map((el) => {
        const { x, y, width, height } = el.getBoundingClientRect()
        return [x, y, width, height]
      }),
    )
  for (const [width, height] of [
    [320, 568],
    [375, 635],
  ]) {
    await page.setViewportSize({ width, height })
    const crop = await area()
    await button(page, 'Frames').click()
    expect(await area()).toEqual(crop)
    await button(page, 'Crop').click()
  }
  await portrait.press('ArrowDown')
  await portrait.press('Control+z')
  await expect(button(page, 'Undo')).toBeDisabled()
  await button(page, 'Frames').click()
  await expect(page.locator('.choices button')).toHaveCount(9)
  await button(page, 'Celestial').click()
  await button(page, 'Preview').click()
  await expect(button(page, '1024 px')).toBeDisabled()
  await page.locator('.format button').click()
  await button(page, '1024 px').click()
  await button(page, 'Undo fit').click()
  await expect(button(page, '1024 px')).toBeDisabled()
  await button(page, '256 px').click()
  const output = page.locator('[data-avatar-output]')
  const read = () =>
    output.evaluate((node) => {
      const canvas = node as HTMLCanvasElement
      const rgba = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
      let raw = ''
      for (let i = 0; i < rgba.length; i += 8192)
        raw += String.fromCharCode(...rgba.subarray(i, i + 8192))
      return { width: canvas.width, height: canvas.height, rgba: btoa(raw) }
    })
  const before = await read()
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    button(page, 'Download PNG').click(),
  ])
  const png = sharp(await file.path())
  expect(await png.metadata()).toMatchObject({ width: 256, height: 256, format: 'png' })
  const { data, info } = await png.ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  expect(data[3]).toBe(0)
  const preview = { ...before, data: Buffer.from(before.rgba, 'base64') }
  const rounded = compareAvatarPixels(preview, { ...info, data })
  if (rounded) {
    // Isolate native encoding from app code. A second native encode must match
    // the downloaded pixels byte for byte, and the canvas must be unchanged.
    expect(await read()).toEqual(before)
    const native = await output.evaluate(async (node) => {
      const blob = await new Promise<Blob | null>((resolve) =>
        (node as HTMLCanvasElement).toBlob(resolve, 'image/png'),
      )
      if (!blob) throw Error('Native PNG encoding failed')
      const reader = new FileReader()
      const result = new Promise<string>((resolve, reject) => {
        reader.onload = () => resolve(String(reader.result).split(',')[1])
        reader.onerror = () => reject(reader.error)
      })
      reader.readAsDataURL(blob)
      return result
    })
    const probe = await sharp(Buffer.from(native, 'base64')).ensureAlpha().raw().toBuffer()
    expect(probe.equals(data)).toBe(true)
    console.log(
      `Avatar PNG: ${rounded} rounded pixels, unchanged Canvas, exact native toBlob match`,
    )
  }
  await expect(button(page, 'Save again')).toBeVisible()
  await page.goBack()
  await expect(page.locator('#avatar-preview')).toBeFocused()
})
