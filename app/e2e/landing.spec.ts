import { test, expect, type Page, type Route } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { expandGallery, button, verifyOriginal } from './helpers'
import AxeBuilder from '@axe-core/playwright'
import historyData from '../src/content/published.json' with { type: 'json' }
import type { Edition } from '../src/content/live'
import { publicCatalog } from '../src/content/publicCatalog'
const catalog = publicCatalog(historyData as Edition[])
const release = catalog.releases[0]
const work = catalog.works.find((w) => w.id === release.cover)!
const root = process.env.NDV_STATIC_TEST_URL || 'http://127.0.0.1:4191/'
const project = root + 'neuro-dreams-verse/'
const collection = 'collections/' + release.slug + '/'
const art = 'wallpapers/' + work.slug + '/'
test('static HTML and editorial links without JS @critical', async ({ browser }) => {
  const page = await browser.newPage({ javaScriptEnabled: false })
  try {
    for (const base of [root, project]) {
      expect((await page.goto(base + collection))?.status()).toBe(200)
      await expect(page.locator('h1')).toHaveText(release.title)
      const links = page.locator('.within .grid').first().locator('a.target')
      await expect(links).toHaveCount(release.members.length)
      for (const [i, id] of release.members.entries())
        await expect(links.nth(i)).toHaveAttribute(
          'href',
          'wallpapers/' + catalog.works.find((w) => w.id === id)!.slug + '/',
        )
      await links.nth(release.members.indexOf(work.id)).click()
      await expect(page).toHaveURL(base + art)
      await expect(page.locator('h1')).toHaveText(work.title)
      const portrait = page.locator('.work > .portrait img')
      await expect(portrait).toBeVisible()
      await expect(portrait).toHaveAttribute('src', work.variants.preview.url)
      await expect(page.locator('a[download]')).toHaveAttribute('href', work.variants.download.url)
      expect((await page.request.get(base + work.variants.preview.url)).status()).toBe(200)
    }
  } finally {
    await page.close()
  }
})

const stored = (page: Page, key: string) =>
  page.evaluate((name) => JSON.parse(localStorage.getItem('ndv.' + name) ?? '[]'), key)
const original = project + work.variants.download.url.slice(2)
const download = (page: Page) => page.locator('.work [data-act=download]')
async function requestOriginal(page: Page) {
  await download(page).click()
  await page.locator('dialog[open] [data-act=webp]').click()
}
async function shareAction(page: Page, name: string) {
  const more = page.locator('.work [data-act=more]')
  if (await more.isVisible()) await more.click()
  await button(page, name).click()
  await expect(page.locator('.more[open]')).toHaveCount(0)
}
test('download geometry, error recovery and notice placement @critical', async ({ page }) => {
  test.setTimeout(80000)
  let pending: Route | undefined
  await page.route(original, (route) => {
    pending = route
  })
  await page.goto(project + art)
  await page.evaluate(() => document.fonts.ready)
  const geometry = () =>
    page.evaluate(() => {
      const box = document.querySelector('.work [data-act=download]')!.getBoundingClientRect()
      return [
        box.width,
        box.height,
        document.querySelector('.work .heart')!.getBoundingClientRect().top - box.top,
      ]
    })
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [430, 932],
    [768, 1024],
    [800, 1000],
    [1024, 768],
    [1440, 960],
    [1920, 1080],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height })
    const before = await geometry()
    pending = undefined
    await requestOriginal(page)
    await expect.poll(() => !!pending).toBe(true)
    expect(await geometry()).toEqual(before)
    await pending!.fulfill({ status: 503 })
    await expect(button(page, 'Retry')).toBeVisible()
    expect(await geometry()).toEqual(before)
    await button(page, 'Dismiss').click()
    await page.locator('.work .info .heart').click()
    await expect(page.locator('.notice.show')).toBeVisible()
    await expect
      .poll(() =>
        page.evaluate(() => {
          const notice = document.querySelector('.notice.show')!.getBoundingClientRect()
          return (
            document.documentElement.scrollWidth <= innerWidth &&
            notice.left >= 0 &&
            notice.right <= innerWidth &&
            [
              ...document.querySelectorAll(
                '.info > .actions > :is(a,button), .work .extra, .enlarge .round',
              ),
            ].every((b) => {
              const box = b.getBoundingClientRect()
              return (
                box.top >= notice.bottom ||
                box.bottom <= notice.top ||
                box.left >= notice.right ||
                box.right <= notice.left
              )
            })
          )
        }),
      )
      .toBe(true)
    await button(page, 'Dismiss').click()
  }
})

test('storage unavailable at mount preserves hydration and session Undo @critical', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  await page.addInitScript(() =>
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new Error('Blocked')
      },
    }),
  )
  await page.goto(project + art)
  await expect(page.locator('.storage-note')).toContainText('temporary')
  const heart = page.locator('.work .info .heart')
  await heart.click()
  await button(page, 'Undo').click()
  await expect(heart).toHaveAttribute('aria-pressed', 'false')
  expect(errors).toEqual([])
})
test('only a verified WebP dispatch reaches Downloads, including retries @critical', async ({
  page,
  context,
}) => {
  const file = work.variants.download
  const bytes = await readFile('public/' + file.url)
  const damaged = Buffer.alloc(file.bytes)
  bytes.copy(damaged, 0, 0, 16)
  const wrong = Buffer.alloc(file.bytes)
  const thumb = await readFile('public/' + work.variants.thumb.url)
  thumb.copy(wrong)
  let hits = 0,
    downloads = 0
  page.on('download', () => downloads++)
  page.on('popup', () => downloads++)
  let respond = (route: Route) => route.continue()
  await page.route(original, (route) => {
    hits++
    return respond(route)
  })
  await page.goto(project + art)
  const action = download(page)
  await expect(action).toBeVisible()
  expect(hits).toBe(0)
  await context.setOffline(true)
  await requestOriginal(page)
  const retry = button(page, 'Retry')
  await expect(retry).toBeVisible()
  await context.setOffline(false)
  for (const failure of [404, 500, 503, 'connectionreset', damaged, bytes.subarray(0, -1), wrong]) {
    respond = (route) =>
      typeof failure === 'number'
        ? route.fulfill({ status: failure })
        : typeof failure === 'string'
          ? route.abort(failure)
          : route.fulfill({ body: failure, contentType: 'image/webp' })
    const request = page.waitForRequest(original)
    await retry.click()
    await request
    await expect(retry).toBeVisible()
    await expect(page.locator('.notice.show')).toContainText('Original unavailable')
    expect(await stored(page, 'requests')).toEqual([])
  }
  expect(downloads).toBe(0)
  await page.unroute(original)
  await verifyOriginal(page, work.title, 'public/' + file.url, retry)
  await expect
    .poll(() => stored(page, 'requests'))
    .toEqual([
      {
        id: work.id,
        format: 'WebP',
        width: file.width,
        height: file.height,
        time: expect.any(Number),
      },
    ])
  expect(downloads).toBe(1)
})

test('pending WebP ignores duplicates and stale responses after cancel or navigation @critical', async ({
  page,
}) => {
  const held: Route[] = []
  await page.route(original, (r) => {
    held.push(r)
  })
  await page.goto(project + art)
  const action = download(page)
  await requestOriginal(page)
  await expect(button(page, 'Cancel')).toBeVisible()
  await action.evaluate((n) => (n as HTMLButtonElement).click())
  await expect.poll(() => held.length).toBe(1)
  await button(page, 'Cancel').click()
  await expect(action).toBeFocused()
  await requestOriginal(page)
  await expect.poll(() => held.length).toBe(2)
  await held[0].continue()
  await expect(action).toHaveAttribute('aria-busy', 'true')
  await page.locator('.work .info a.series').first().click()
  await expect(page.locator('.cover')).toBeVisible()
  await held[1].continue()
  await page.goBack()
  await expect(action).toHaveAttribute('aria-busy', 'false')
  expect(await stored(page, 'requests')).toEqual([])
})

test('Undo restores folders and order across gallery and landing tabs @critical', async ({
  page,
  context,
}) => {
  const other = catalog.works.find((w) => w.id !== work.id)!
  const saved = [1, work.id, 2]
  const folders = [
    { id: 'one', name: 'First', ids: [work.id, 2] },
    { id: 'two', name: 'Second', ids: [1, work.id] },
  ]
  await page.goto(project + art)
  await page.evaluate(
    (data) => {
      for (const [k, v] of Object.entries(data)) localStorage.setItem('ndv.' + k, JSON.stringify(v))
    },
    { saved, folders },
  )
  await page.reload()
  const gallery = await context.newPage()
  await gallery.goto(project + '#/wallpapers')
  const heart = page.locator('.work .info .heart')
  await expandGallery(gallery)
  const same = gallery.locator('[data-save="' + work.id + '"]')
  await expect(same).toHaveAttribute('aria-pressed', 'true')
  await heart.click()
  await expect(same).toHaveAttribute('aria-pressed', 'false')
  await button(gallery, 'Save ' + other.title).click()
  await button(page, 'Undo').press('Enter')
  await expect(same).toHaveAttribute('aria-pressed', 'true')
  expect(await stored(page, 'folders')).toEqual(folders)
  expect(await stored(page, 'saved')).toEqual([...saved, other.id])
  await heart.click()
  await expect(same).toHaveAttribute('aria-pressed', 'false')
  await same.click()
  await expect(heart).toHaveAttribute('aria-pressed', 'true')
  await button(page, 'Undo').click()
  await page.reload()
  await expect(heart).toHaveAttribute('aria-pressed', 'true')
  expect(await stored(page, 'saved')).toEqual([1, 2, other.id, work.id])
  expect(await stored(page, 'folders')).toEqual(
    folders.map((f) => ({ ...f, ids: f.ids.filter((id) => id !== work.id) })),
  )
})

test('Preview keeps Undo accessible in the editor and after returning @critical', async ({
  page,
}) => {
  await page.goto(project + art)
  const trigger = page.locator('#work-preview')
  await trigger.press('Enter')
  const heart = page.locator('.editor .heart')
  await heart.click()
  await expect(page.locator('.notice.show')).toContainText(/saved/i)
  await button(page, 'Undo').press('Enter')
  await expect(heart).toHaveAttribute('aria-pressed', 'false')
  await heart.click()
  await button(page, 'Back from preview').click()
  await expect(trigger).toBeFocused()
  await button(page, 'Undo').click()
  await expect(page.locator('.work .info .heart')).toHaveAttribute('aria-pressed', 'false')
  expect(await stored(page, 'recent')).toEqual([work.id])
  await page.goForward()
  await expect(heart).toBeVisible()
  await page.goBack()
  await expect(trigger).toBeFocused()
})

test('bookmark Undo, rapid toggles, timeout and temporary storage @critical', async ({ page }) => {
  await page.goto(project + collection)
  const bookmark = page.locator('.collection .series .actions button[aria-pressed]')
  await bookmark.click()
  await button(page, 'Undo').click()
  await expect(bookmark).toHaveAttribute('aria-pressed', 'false')
  await bookmark.click()
  await bookmark.click()
  await button(page, 'Undo').click()
  await page.reload()
  await expect(bookmark).toHaveAttribute('aria-pressed', 'true')
  await page.goto(project + art)
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new Error('Quota')
    }
  })
  const heart = page.locator('.work .info .heart')
  await heart.click()
  await heart.click()
  await heart.click()
  await expect(page.locator('.storage-note')).toContainText('temporary')
  await expect(page.locator('.notice.show')).toContainText(/saved/i)
  await expect(page.locator('.notice.show')).toContainText('Temporary storage')
  await expect
    .poll(() =>
      page.evaluate(() => {
        const warning = document.querySelector('.storage-note')!.getBoundingClientRect()
        const toast = document.querySelector('.notice.show')!.getBoundingClientRect()
        return toast.top >= warning.bottom || toast.bottom <= warning.top
      }),
    )
    .toBe(true)
  await page.mouse.move(0, 0)
  await expect(page.locator('.notice.show')).toHaveCount(0, { timeout: 10000 })
  await page.reload()
  await expect(heart).toHaveAttribute('aria-pressed', 'false')
})
test('failed portrait can be retried after hydration @critical', async ({ page }) => {
  await page.route(project + work.variants.preview.url.slice(2), (r) => r.abort())
  await page.goto(project + art)
  await button(page, 'Retry ' + work.title).click()
  await expect
    .poll(() =>
      page.locator('.work > .portrait img').evaluate((n) => (n as HTMLImageElement).naturalWidth),
    )
    .toBe(work.variants.preview.width)
  await expect(page.locator('.work > .portrait .failed')).toHaveCount(0)
})
test('public layout, keyboard, accessibility and metadata @critical', async ({ page }) => {
  test.setTimeout(90000)
  const errors: string[] = []
  await page.addInitScript(() => {
    if (!PerformanceObserver.supportedEntryTypes.includes('layout-shift')) return
    let shift = 0
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const change = entry as PerformanceEntry & { hadRecentInput: boolean; value: number }
        if (!change.hadRecentInput) shift += change.value
      }
      if (shift > 0.05) console.error('Unexpected layout shift', shift)
    }).observe({ type: 'layout-shift', buffered: true })
  })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('request', (r) => {
    if (r.url().includes('-download.')) errors.push(r.url())
  })
  for (const path of [collection, art]) {
    await page.goto(project + path)
    await page.reload()
    await expect(page.locator('link[rel=canonical]')).toHaveCount(1)
    for (const key of [
      'description',
      'og:title',
      'og:type',
      'og:description',
      'og:site_name',
      'og:url',
      'og:image',
      'og:image:alt',
      'og:image:width',
      'og:image:height',
      'og:image:type',
      'twitter:card',
      'twitter:title',
      'twitter:description',
      'twitter:image',
      'twitter:image:alt',
    ]) {
      await expect(
        page.locator('meta[name="' + key + '"],meta[property="' + key + '"]'),
      ).toHaveAttribute('content', /.+/)
    }
    if (path === collection) {
      await page.locator('.series .actions button[aria-pressed]').press('Tab')
      await expect(button(page, 'Save all')).toBeFocused()
    } else {
      await page.locator('#work-preview').press('Tab')
      await expect(download(page)).toBeFocused()
    }
    for (const width of [320, 390, 430, 768, 800, 1024, 1280, 1440, 1920, 844]) {
      await page.setViewportSize({ width, height: width === 844 ? 390 : 850 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      )
      if (width === 390 || width === 1440) {
        const result = await new AxeBuilder({ page }).analyze()
        expect(result.violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([])
      }
    }
  }
  expect(errors).toEqual([])
})
test('canonical sharing, favorites and preview history @critical', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', {
      value: (data: ShareData) => sessionStorage.setItem('sent', data.url!),
    })
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: (url: string) => sessionStorage.setItem('copied', url) },
    })
  })
  for (const path of [collection, art]) {
    await page.goto(project + path + '?q=private')
    const canonical = await page.locator('link[rel=canonical]').getAttribute('href')
    await shareAction(page, 'Share')
    await shareAction(page, 'Copy link')
    expect(await page.evaluate(() => [sessionStorage.sent, sessionStorage.copied])).toEqual([
      canonical,
      canonical,
    ])
  }
  await page.locator('.work .info .heart').click()
  await page.reload()
  await expect(page.locator('.work .info .heart')).toHaveAttribute('aria-pressed', 'true')
  await page.locator('#work-preview').press('Enter')
  await expect(page.locator('.editor [data-act=jpg]')).toBeEnabled()
  await page.goBack()
  await expect(page.locator('.editor')).toHaveCount(0)
  await page.goForward()
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('.editor [data-act=jpg]').click(),
  ])
  expect(file.suggestedFilename()).toMatch(/\.jpg$/i)
  await page.keyboard.press('Escape')
  await expect(page.locator('.editor')).toHaveCount(0)
  await page.goto(project + '#/wallpapers?art=' + work.slug)
  await expect(page.locator('.editor')).toBeVisible()
  await page.getByRole('button', { name: 'Copy wallpaper link' }).click()
  expect(await page.evaluate(() => sessionStorage.copied)).toContain('/' + art)
})
