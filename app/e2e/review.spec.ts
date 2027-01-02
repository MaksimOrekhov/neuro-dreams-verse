import { jpg, webp, crop, chooseRatio } from './previewHelpers'
import { test, expect, type Page } from '@playwright/test'
import { button, verifyOriginal } from './helpers'

const url = './#/wallpapers?art=moonveil'
const original = '**/art0.webp'
const preview = '**/art0-v1-preview.webp'
const log = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('ndv.requests') ?? '[]'))
const share = (page: Page) => button(page, 'Share cropped JPG')
const now = (page: Page) => button(page, 'Share now')

const saveOriginal = (page: Page) =>
  verifyOriginal(page, 'Moonveil', 'public/art0.webp', webp(page))

async function mock(page: Page, mode: 'expired' | 'denied' | 'abort' | 'unsupported' | 'ok') {
  await page.addInitScript((scenario) => {
    const state = { calls: 0, encoded: 0, checked: 0, active: scenario !== 'expired', sent: '' }
    Object.assign(window, { state })
    const encode = HTMLCanvasElement.prototype.toBlob
    HTMLCanvasElement.prototype.toBlob = function (cb, type, q) {
      state.encoded++
      encode.call(this, cb, type, q)
    }
    Object.defineProperty(navigator, 'userActivation', {
      value: {
        get isActive() {
          return state.active
        },
      },
    })
    Object.defineProperty(navigator, 'canShare', {
      value: ({ files }: { files: File[] }) => {
        state.checked++
        return scenario !== 'unsupported' && files[0].size > 100 && files[0].type === 'image/jpeg'
      },
    })
    Object.defineProperty(navigator, 'share', {
      value: async ({ files }: { files: File[] }) => {
        state.calls++
        if (scenario === 'abort') throw new DOMException('Dismissed', 'AbortError')
        if (scenario === 'denied' && state.calls === 1)
          throw new DOMException('Tap again', 'NotAllowedError')
        state.sent = files[0].name
      },
    })
  }, mode)
}

const state = (page: Page) =>
  page.evaluate(
    () =>
      (
        window as unknown as {
          state: { calls: number; encoded: number; checked: number; sent: string }
        }
      ).state,
  )

test('failed preview allows verified original @critical', async ({ page }) => {
  await mock(page, 'ok')
  let requests = 0
  await page.route(original, (route) => {
    requests++
    return route.continue()
  })
  await page.route(preview, (route) => route.abort())
  await page.goto(url)
  await expect(crop(page).getByRole('button', { name: 'Retry' })).toBeVisible()
  await expect(jpg(page)).toBeDisabled()
  await expect(share(page)).toBeDisabled()
  expect(requests).toBe(0)
  await saveOriginal(page)
  expect(requests).toBe(1)
  expect(await log(page)).toMatchObject([{ id: 0, format: 'WebP' }])
})

test('preview retry restores both crop actions without requesting the original @critical', async ({
  page,
}) => {
  await mock(page, 'ok')
  const requests: string[] = []
  page.on('request', (req) => requests.push(req.url()))
  await page.route(preview, (route) => route.abort())
  await page.goto(url)
  await expect(crop(page).getByRole('button', { name: 'Retry' })).toBeVisible()
  await expect(jpg(page)).toBeDisabled()
  await expect(share(page)).toBeDisabled()
  await crop(page).getByRole('button', { name: 'Retry' }).click()
  expect(requests.filter((u) => u.endsWith('/art0.webp'))).toHaveLength(0)
  await expect(jpg(page)).toBeEnabled()
  await expect(share(page)).toBeEnabled()
})

test('original failure leaves working preview and retry records only the successful request @critical', async ({
  page,
}) => {
  await page.route(original, (route) => route.fulfill({ status: 404 }), { times: 1 })
  await page.goto(url)
  await expect(jpg(page)).toBeEnabled()
  const before = await jpg(page).boundingBox()
  await webp(page).click()
  await expect(page.getByText(/Original unavailable/)).toBeVisible()
  await expect(jpg(page)).toBeEnabled()
  expect(await jpg(page).boundingBox()).toEqual(before)
  expect(await log(page)).toEqual([])
  await saveOriginal(page)
  expect(await log(page)).toMatchObject([{ format: 'WebP' }])
})

test('both unavailable preserve independent recovery actions', async ({ page }) => {
  await page.route(preview, (route) => route.abort())
  await page.route(original, (route) => route.abort())
  await page.goto(url)
  await expect(crop(page).getByRole('button', { name: 'Retry' })).toBeVisible()
  await webp(page).click()
  await expect(page.getByText(/Original unavailable/)).toBeVisible()
  await expect(jpg(page)).toBeDisabled()
  expect(await log(page)).toEqual([])
  await crop(page).getByRole('button', { name: 'Retry' }).click()
  await expect(jpg(page)).toBeEnabled()
})

test('catalog does not count a corrupt original', async ({ page }) => {
  await page.route(original, (route) => route.fulfill({ body: 'broken' }))
  await page.goto('./#/wallpapers?sort=oldest')
  await page.locator('article[data-work="0"] .file').click()
  await expect(page.getByText(/Original unavailable/)).toBeVisible()
  expect(await log(page)).toEqual([])
})

test('slow preparation and expired activation require a fresh click using the same File @critical', async ({
  page,
}) => {
  await mock(page, 'expired')
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(original, async (route) => {
    await gate
    await route.continue()
  })
  await page.goto(url)
  await expect(share(page)).toBeEnabled()
  const before = await jpg(page).boundingBox()
  await share(page).click()
  await expect(share(page)).toBeDisabled()
  await expect(button(page, 'Cancel preparing JPG')).toBeVisible()
  release()
  await expect(now(page)).toBeVisible()
  expect(await state(page)).toMatchObject({ calls: 0, encoded: 1, checked: 1 })
  expect(await jpg(page).boundingBox()).toEqual(before)
  await now(page).click()
  expect(await state(page)).toMatchObject({ calls: 1, encoded: 1, sent: 'Moonveil.jpg' })
  await expect(now(page)).toHaveCount(0)
  expect(await log(page)).toEqual([])
})

test('NotAllowedError retries immediately without preparing twice', async ({ page }) => {
  await mock(page, 'denied')
  await page.goto(url)
  await share(page).click()
  await now(page).click()
  expect(await state(page)).toMatchObject({ calls: 2, encoded: 1, sent: 'Moonveil.jpg' })
})

test('AbortError is silent and download can reuse the file', async ({ page }) => {
  await mock(page, 'abort')
  await page.goto(url)
  await share(page).click()
  await expect.poll(async () => (await state(page)).calls).toBe(1)
  await expect(page.locator('.notice.show')).toHaveCount(0)
  await Promise.all([page.waitForEvent('download'), jpg(page).click()])
  expect((await state(page)).encoded).toBe(1)
})

test('unsupported actual file offers the prepared JPG instead', async ({ page }) => {
  await mock(page, 'unsupported')
  await page.goto(url)
  await share(page).click()
  await expect(page.getByText(/Sharing unavailable/)).toBeVisible()
  await Promise.all([page.waitForEvent('download'), jpg(page).click()])
  expect(await state(page)).toMatchObject({ calls: 0, encoded: 1, checked: 1 })
})

test('no Web Share API leaves Download JPG available', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { value: undefined })
  })
  await page.goto(url)
  await expect(jpg(page)).toBeEnabled()
  await expect(share(page)).toHaveCount(0)
})

test('prepared files expire on ratio, zoom, drag, reset, navigation and close', async ({
  page,
}) => {
  await mock(page, 'expired')
  await page.goto(url)
  const frame = crop(page)
  const actions = [
    () => chooseRatio(page, 16),
    async () => {
      await frame.focus()
      await page.keyboard.press('+')
    },
    async () => {
      const r = (await frame.boundingBox())!
      await page.mouse.move(r.x + 50, r.y + r.height * 0.55)
      await page.mouse.down()
      await page.mouse.move(r.x + 75, r.y + r.height * 0.55)
      await page.mouse.up()
    },
    () => button(page, 'Reset crop').click(),
    () => button(page, 'Next artwork').click(),
    () => button(page, 'Back from preview').click(),
  ]
  for (const action of actions) {
    await share(page).click()
    await expect(now(page)).toBeVisible()
    await action()
    await expect(now(page)).toHaveCount(0)
  }
  await page.goto('./#/wallpapers?sort=oldest')
  await page.locator('#preview-0').click()
  await share(page).click()
  await now(page).click()
  expect(await state(page)).toMatchObject({ encoded: 7, calls: 1, sent: 'Moonveil.jpg' })
})
