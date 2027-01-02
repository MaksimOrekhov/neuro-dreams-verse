import { jpg, crop as previewFrame, photo, cropPixels } from './previewHelpers'
import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { button, afterMoonveil, requestGate } from './helpers'
import assets from '../src/content/holly-archer-v1.assets'
import { initialFrame } from '../src/fit'

test('HD fitting uses only derivatives until export and delivers clean full-source pixels @critical', async ({
  page,
}) => {
  const file = assets['holly-archer'].download
  const urls: string[] = []
  page.on('request', (req) => urls.push(req.url()))
  await page.goto('./#/preview/holly-archer')
  const action = jpg(page)
  await expect(action).toBeEnabled()
  await expect(action).toContainText('1004 × 2176')
  const frame = previewFrame(page)
  const size = await photo(page).evaluate((el: HTMLImageElement) => [
    el.naturalWidth,
    Math.round(el.getBoundingClientRect().width),
  ])
  expect(size[0]).toBe(assets['holly-archer'].preview.width)
  expect(size[0]).toBeGreaterThanOrEqual(size[1])
  const clock = await page.locator('.phone .clock').boundingBox()
  const rect = await frame.boundingBox()
  expect(clock!.y + clock!.height).toBeLessThan(rect!.y + rect!.height * 0.24)
  expect(Math.abs(clock!.x + clock!.width / 2 - rect!.x - rect!.width / 2)).toBeLessThan(2)
  await button(page, 'Home').last().click()
  await expect(page.locator('.phone .apps.tray')).toBeVisible()
  await button(page, 'Lock').click()
  expect(urls.filter((u) => u.includes('download.webp'))).toHaveLength(0)
  const [download] = await Promise.all([page.waitForEvent('download'), action.click()])
  expect(urls.filter((u) => u.includes('download.webp'))).toHaveLength(1)
  const crop = initialFrame(file, 9 / 19.5, '62% 30%')
  await page.evaluate(() => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.hidden = true
    document.body.append(input)
  })
  const input = page.locator('input[type=file]')
  await input.setInputFiles([await download.path(), 'public/' + file.url])
  const mean = await input.evaluate(async (el, c) => {
    const files = (el as HTMLInputElement).files!
    const [jpg, original] = await Promise.all([
      createImageBitmap(files[0]),
      createImageBitmap(files[1]),
    ])
    if (jpg.width !== c.width || jpg.height !== c.height) throw Error('Incorrect export resolution')
    const canvas = document.createElement('canvas')
    canvas.width = c.width
    canvas.height = c.height
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(original, -c.x, -c.y)
    const expected = ctx.getImageData(0, 0, c.width, c.height).data
    ctx.drawImage(jpg, 0, 0)
    const actual = ctx.getImageData(0, 0, c.width, c.height).data
    let sum = 0
    for (let i = 0; i < actual.length; i++) sum += Math.abs(actual[i] - expected[i])
    return sum / (c.width * c.height * 3)
  }, crop)
  expect(mean).toBeLessThan(3)
})

test('home and catalog avoid originals, cancellation and switching cannot log stale downloads @critical', async ({
  page,
}) => {
  const seen: string[] = []
  page.on('request', (r) => seen.push(r.url()))
  await page.goto('./#/home')
  await expect(page.locator('.deck h1')).toBeVisible()
  await page.goto('./#/wallpapers?sort=oldest')
  await expect(page.locator('#preview-0')).toBeVisible()
  const devices = requestGate()
  await page.route('**/devices.json', async (route) => {
    await devices.promise
    await route.continue()
  })
  await page.goto('./#/wallpapers?art=moonveil')
  const action = jpg(page)
  const editor = page.locator('.editor')
  const cancel = button(page, 'Cancel preparing JPG')
  await expect(action).toBeEnabled()
  await expect(editor).toHaveAttribute('data-device', 'auto')
  expect(seen.filter((u) => /\/art\d.webp/.test(u))).toHaveLength(0)
  const original = requestGate()
  let requests = 0
  await page.route('**/art0.webp', async (route) => {
    requests++
    await original.promise
    await route.continue().catch(() => {})
  })
  try {
    await action.click()
    await expect.poll(() => requests).toBe(1)
    await expect(action).toHaveCount(0)
    await expect(cancel).toBeVisible()
    // Completing the phone list must not invalidate an in-flight export on Auto.
    devices.resolve()
    await editor.locator('[data-act=device]').click()
    await expect(page.locator('[data-value=apple-iphone-se-3rd-gen]')).toBeAttached()
    await button(page, 'Close Device').click()
    await expect(editor).toHaveAttribute('data-device', 'auto')
    await cancel.click()
    await expect(action).toBeEnabled()
    await action.click()
    await expect.poll(() => requests).toBe(2)
    await expect(cancel).toBeVisible()
    await button(page, 'Next artwork').click()
    await expect(page.locator('.editor h1')).toHaveText(afterMoonveil().name)
  } finally {
    devices.resolve()
    original.resolve()
  }
  await page.unroute('**/art0.webp')
  await expect(action).toBeEnabled()
  await Promise.all([page.waitForEvent('download'), action.click()])
  const log = await page.evaluate(() => JSON.parse(localStorage.getItem('ndv.requests') ?? '[]'))
  expect(log.map((entry: { id: number }) => entry.id)).toEqual([afterMoonveil().id])
})

test('missing and corrupt originals fail without stale history and allow retry', async ({
  page,
}) => {
  await page.goto('./#/wallpapers?art=moonveil')
  const action = jpg(page)
  const damaged = await readFile('public/art0.webp')
  damaged.fill(0, 20)
  for (const status of [404, 200]) {
    await page.route(
      '**/art0.webp',
      (route) =>
        route.fulfill({
          status,
          contentType: 'image/webp',
          body: status === 404 ? 'missing' : damaged,
        }),
      {
        times: 1,
      },
    )
    await action.click()
    await expect(page.getByText(/Could not create/)).toBeVisible()
    await expect(action).toBeEnabled()
    expect(
      await page.evaluate(() => JSON.parse(localStorage.getItem('ndv.requests') ?? '[]')),
    ).toEqual([])
  }
  await Promise.all([page.waitForEvent('download'), action.click()])
})

test('repeated previews release canvases and Blob URLs', async ({ page }) => {
  await page.addInitScript(() => {
    const active = new Set<string>()
    const create = URL.createObjectURL.bind(URL),
      revoke = URL.revokeObjectURL.bind(URL)
    URL.createObjectURL = (blob) => {
      const url = create(blob)
      active.add(url)
      return url
    }
    URL.revokeObjectURL = (url) => {
      active.delete(url)
      revoke(url)
    }
    const encoded: HTMLCanvasElement[] = []
    const encode = HTMLCanvasElement.prototype.toBlob
    HTMLCanvasElement.prototype.toBlob = function (cb, type, q) {
      if (type === 'image/jpeg') encoded.push(this)
      encode.call(this, cb, type, q)
    }
    Object.assign(window, { active, encoded })
  })
  await page.goto('./#/wallpapers?sort=oldest')
  for (let i = 0; i < 4; i++) {
    await page.locator('#preview-0').click()
    await Promise.all([page.waitForEvent('download'), jpg(page).click()])
    await button(page, 'Back from preview').click()
    await expect(page.locator('.editor')).toHaveCount(0)
    expect(
      await page.evaluate(() =>
        (window as unknown as { encoded: HTMLCanvasElement[] }).encoded.map((el) => el.width),
      ),
    ).toEqual(Array(i + 1).fill(0))
  }
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as Window & typeof globalThis & { active: Set<string> }).active.size,
      ),
    )
    .toBe(0)
})

test('touch pinch, drag and reset keep controls stationary and share a clean JPEG', async ({
  page,
  context,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'canShare', { value: () => true })
    Object.defineProperty(navigator, 'share', {
      value: async ({ files }: { files: File[] }) => {
        const bitmap = await createImageBitmap(files[0])
        document.body.dataset.shared = [
          files[0].name,
          files[0].type,
          bitmap.width,
          bitmap.height,
        ].join(',')
        bitmap.close()
      },
    })
  })
  await page.goto('./#/preview/holly-archer')
  const action = jpg(page)
  await expect(action).toBeEnabled()
  const controls = await action.boundingBox()
  const frame = previewFrame(page)
  const rect = await frame.boundingBox()
  const session = await context.newCDPSession(page)
  const touch = (x: number, id: number) => ({
    x: rect!.x + x * rect!.width,
    y: rect!.y + rect!.height * 0.5,
    id,
  })
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [touch(0.35, 1), touch(0.65, 2)],
  })
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [touch(0.2, 1), touch(0.8, 2)],
  })
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect(page.locator('output')).toHaveText('200%')
  const pixels = () => cropPixels(page)
  const before = await pixels()
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [touch(0.5, 1)],
  })
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [touch(0.7, 1)],
  })
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  expect(await pixels()).not.toBe(before)
  await button(page, 'Reset crop').click()
  await expect(action).toContainText('1004 × 2176')
  expect(await action.boundingBox()).toEqual(controls)
  await button(page, 'Share cropped JPG').click()
  await expect(page.locator('body')).toHaveAttribute(
    'data-shared',
    'Holly Archer.jpg,image/jpeg,1004,2176',
  )
})

test('old encoder completing after navigation cannot trigger a download', async ({ page }) => {
  await page.addInitScript(() => {
    const encode = HTMLCanvasElement.prototype.toBlob
    HTMLCanvasElement.prototype.toBlob = function (cb, type, q) {
      encode.call(
        this,
        (blob) => {
          document.body.dataset.encoded = 'yes'
          document.addEventListener('finish', () => cb(blob), { once: true })
        },
        type,
        q,
      )
    }
  })
  await page.goto('./#/wallpapers?art=moonveil')
  await jpg(page).click()
  await expect(page.locator('body')).toHaveAttribute('data-encoded', 'yes')
  await button(page, 'Next artwork').click()
  await button(page, 'Next artwork').click()
  await expect(page.locator('.editor h1')).toHaveText(afterMoonveil(2).name)
  await page.evaluate(() => document.dispatchEvent(new Event('finish')))
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem('ndv.requests') ?? '[]')),
  ).toEqual([])
})
