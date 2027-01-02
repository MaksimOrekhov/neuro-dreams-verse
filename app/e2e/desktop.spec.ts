import { seed, button } from './helpers'
import { artworks } from '../src/staticCatalog'
import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import fixture from '../fixtures/desktop/edition.json' with { type: 'json' }
import type { DesktopWork } from '../src/desktopContract'

async function serve(
  page: Page,
  size: number,
  metadata?: { themes: string[]; description: string },
) {
  const assets = new Map<string, string>()
  const works = Array.from({ length: size }, (_, i) => {
    const work = structuredClone(fixture.works[i % 2]) as DesktopWork
    work.id += i * 10
    work.slug += '-' + i
    work.title += ' ' + i
    if (i < 3) {
      const x = [0.76, 0.25, 0.5][i]
      work.focus = { x, y: 0.45 }
      work.palette = [i === 0 ? '#2266ff' : '#dd1421']
      work.protectedAreas = [{ x: x - 0.1, y: 0.3, width: 0.2, height: 0.25 }]
    } else if (i === 3) {
      work.focus = { x: 0.25, y: 0.45 }
      work.palette = ['#FFFFFF']
      work.protectedAreas = [{ x: 0.1, y: 0.3, width: 0.8, height: 0.25 }]
    }
    for (const file of [work.thumb, work.preview, ...Object.values(work.downloads)]) {
      const path = join('fixtures/desktop', file.path)
      file.path = 'media/' + file.sha256 + '.' + file.format
      assets.set(file.path, path)
    }
    return work
  })
  const release = { ...fixture.release, ...metadata, members: works.map((w) => w.id) }
  const editions = size ? [{ ...fixture, works, release }] : []
  const media: string[] = []
  await page.route('**/desktop/catalog.json', (r) =>
    r.fulfill({ json: { schemaVersion: 1, revision: '1', editions } }),
  )
  await page.route('**/desktop/media/**', (r) => {
    const file = r.request().url().split('/desktop/')[1]
    media.push(file)
    const path = assets.get(file)
    return path
      ? r.fulfill({
          contentType: file.endsWith('.png') ? 'image/png' : 'image/webp',
          body: readFileSync(path),
        })
      : r.abort()
  })
  return media
}
async function pickFilter(page: Page, label: string, value: string) {
  const trigger = page.getByRole('button', { name: new RegExp('^' + label + ', ') })
  await trigger.click()
  await page.getByRole('option', { name: value, exact: true }).click()
  await expect(trigger).toHaveAccessibleName(label + ', ' + value)
}

const direct = './?desktop=true#/desktop'

test('Desktop off hides navigation and never reads the channel', async ({ page }) => {
  const requests: string[] = []
  page.on('request', (req) => {
    if (req.url().includes('/desktop/')) requests.push(req.url())
  })
  await page.goto('./#/desktop')
  await page.getByRole('link', { name: 'Back to Gallery' }).click()
  await expect(page.getByRole('heading', { name: 'Gallery', exact: true })).toBeVisible()
  await expect(page.locator('#desktop-entry')).toHaveCount(0)
  expect(requests).toEqual([])
})

for (const size of [0, 1, 2, 3, 9])
  test('Desktop launch with ' + size + ' works', async ({ page }) => {
    const requests = await serve(page, size)
    await page.goto(direct)
    if (!size) {
      await expect(page.getByText('The first desktop release will appear here.')).toBeVisible()
      await page.getByRole('link', { name: 'Back to Gallery' }).click()
      await expect(page.locator('#desktop-entry')).toHaveCount(0)
      return
    }
    await expect(page.locator('.scene img')).toBeVisible()
    await expect(page.locator('.tile')).toHaveCount(size)
    await expect(page.locator('.ticks i')).toHaveCount(size === 1 ? 0 : Math.min(size, 7))
    if (size > 1) {
      await expect(page.getByRole('button', { name: 'Play slideshow' })).toBeVisible()
      await page.locator('.cinema').press('ArrowLeft')
      await expect(page.locator('.caption h2')).toHaveText(
        new RegExp(' ' + (Math.min(size, 7) - 1) + '$'),
      )
    }
    expect(requests.some((p) => p.endsWith('.png'))).toBe(false)
  })

test('Desktop @critical keeps the mobile home and explicit navigation at 740/741', async ({
  page,
}) => {
  const media = await serve(page, 8)
  await page.setViewportSize({ width: 741, height: 820 })
  await page.goto('./?desktop=true')
  await expect(page.locator('.world')).toHaveClass(/on-home/)
  await expect(page.locator('.dock a')).toHaveText([
    'Home',
    'Gallery',
    'Desktop',
    'Collections',
    'Saved',
  ])
  expect(media).toHaveLength(0)
  await page.setViewportSize({ width: 740, height: 820 })
  await expect(page.locator('.dock a')).toHaveCount(4)
  await page.locator('.dock a').nth(1).click()
  await page.locator('#desktop-entry').click()
  await expect(page.locator('.scene img')).toBeVisible()
  for (const [width, cols] of [
    [320, 1],
    [740, 1],
    [741, 2],
    [1000, 2],
    [1001, 3],
    [1799, 3],
    [1800, 4],
  ]) {
    await page.setViewportSize({ width, height: 820 })
    await expect(page).toHaveURL(/#\/desktop$/)
    expect(
      await page
        .locator('.landscapes')
        .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length),
    ).toBe(cols)
    expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true)
  }
  await page.goBack()
  await expect(page.locator('.on-gallery')).toBeVisible()
})

test('Desktop slides preserve filtered and unfiltered cards, scroll and keyboard focus', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await serve(page, 16)
  await page.goto(direct)
  await expect(page.locator('.scene.left')).toBeVisible()
  const capture = () =>
    page.locator('.tile').evaluateAll((nodes) =>
      nodes.map((el) => {
        const { x, y, width, height } = el.getBoundingClientRect()
        return [el.id, x, y, width, height]
      }),
    )
  for (const filter of [false, true]) {
    if (filter) {
      await page.getByRole('button', { name: 'Filters' }).click()
      await pickFilter(page, 'Resolution', '4K')
      await expect(page.locator('.tile')).toHaveCount(8)
    }
    const card = page.locator('.tile').nth(4)
    await card.focus()
    await page.evaluate(() => document.fonts.ready)
    const before = await capture()
    for (let i = 1; i <= 3; i++) {
      await page
        .getByRole('button', { name: 'Next artwork' })
        .evaluate((el) => (el as HTMLElement).click())
      await expect(page.locator('.caption h2')).toHaveText(
        new RegExp(' ' + (i + (filter ? 3 : 0)) + '$'),
      )
      if (!filter)
        await expect(page.locator('.scene').last()).toHaveClass(
          new RegExp(i === 1 ? 'right' : 'outside'),
        )
      await expect(card).toBeFocused()
      expect(await capture()).toEqual(before)
    }
  }
  await page.keyboard.press('/')
  await page.getByRole('searchbox').fill('Character 10')
  await expect(page.locator('.tile')).toHaveCount(1)
  await page.locator('.tile').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(page.locator('.tile')).toBeFocused()
  await expect(page.getByRole('searchbox')).toHaveValue('Character 10')
})

test('Desktop waits seven seconds, pauses on manual changes and honors reduced motion', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await serve(page, 3)
  await page.clock.install()
  await page.goto(direct)
  await expect(page.locator('.scene img')).toBeVisible()
  await page.clock.fastForward(5000)
  await expect(page.locator('.caption h2')).toHaveText(/ 0$/)
  await page.clock.fastForward(2100)
  await expect(page.locator('.caption h2')).toHaveText(/ 1$/)
  await page.locator('.cinema').press('ArrowRight')
  await expect(page.locator('.caption h2')).toHaveText(/ 2$/)
  await page.clock.fastForward(15000)
  await expect(page.locator('.caption h2')).toHaveText(/ 2$/)
  await page.getByRole('button', { name: 'Play slideshow' }).click()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(page.getByRole('button', { name: 'Play slideshow' })).toBeVisible()
})

test('Desktop combines filters, switches density and restores a scrolled catalog', async ({
  page,
}) => {
  await serve(page, 24)
  await page.goto(direct)
  await page.getByRole('button', { name: 'Filters' }).click()
  await pickFilter(page, 'Theme', 'Character')
  await pickFilter(page, 'Color', 'Red')
  await pickFilter(page, 'Ratio', '16:9')
  await pickFilter(page, 'Resolution', '4K')
  await expect(page.locator('.tile')).toHaveCount(1)
  await page.reload()
  const color = button(page, 'Color, Red')
  await expect(page.locator('.tile')).toHaveCount(1)
  await color.press('ArrowDown')
  await expect(page.getByRole('listbox', { name: 'Color' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(color).toBeFocused()
  await pickFilter(page, 'Color', 'All')
  await expect(page).not.toHaveURL(/color=/)
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await page.getByRole('button', { name: 'Compact layout' }).click()
  await pickFilter(page, 'Sort wallpapers', 'Oldest')
  await expect(page.locator('.tile').first()).toContainText('23')
  await expect(page.locator('.landscapes')).toHaveClass(/compact/)
  await page.locator('.tile').nth(15).focus()
  const top = await page.evaluate(() => scrollY)
  expect(top).toBeGreaterThan(300)
  await page.locator('.dock a').last().click()
  await expect(page.locator('.on-saved')).toBeVisible()
  await page.goBack()
  await expect(page.locator('.tile').first()).toContainText('23')
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(top)
})

test('Desktop retains the decoded slide on error and retries the requested preview', async ({
  page,
}) => {
  await serve(page, 3)
  await page.goto(direct)
  await expect(page.locator('.scene img')).toBeVisible()
  await page.route('**/media/' + fixture.works[1].preview.sha256 + '.webp', (r) => r.abort(), {
    times: 1,
  })
  await page.getByRole('button', { name: 'Next artwork' }).click()
  await expect(page.getByRole('button', { name: 'Retry preview' })).toBeVisible()
  await expect(page.locator('.caption h2')).toHaveText(/ 0$/)
  await page.getByRole('button', { name: 'Retry preview' }).click()
  await expect(page.locator('.caption h2')).toHaveText(/ 1$/)
})

test('Desktop swipe pauses and waits for the next preview before switching', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await serve(page, 2)
  await page.goto(direct)
  await expect(page.locator('.scene img')).toBeVisible()
  let release!: () => void
  const wait = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/media/' + fixture.works[1].preview.sha256 + '.webp', async (r) => {
    await wait
    await r.fallback()
  })
  await page.locator('.cinema').evaluate((el) => {
    for (const [type, clientX] of [
      ['touchstart', 275],
      ['touchmove', 75],
      ['touchend', 65],
    ] as const) {
      const touch = new Touch({ identifier: 1, target: el, clientX, clientY: 120 })
      el.dispatchEvent(
        new TouchEvent(type, {
          bubbles: true,
          touches: type === 'touchend' ? [] : [touch],
          changedTouches: [touch],
        }),
      )
    }
  })
  try {
    await expect(page.getByRole('button', { name: 'Play slideshow' })).toBeVisible()
    await expect(page.locator('.caption h2')).toHaveText(/ 0$/)
  } finally {
    release()
  }
  await expect(page.locator('.caption h2')).toHaveText(/ 1$/)
})

test('Desktop fitting keeps the same target under a second click @critical', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await serve(page, 2)
  await page.goto(direct + '?view=desktop-character-0')
  await button(page, 'Preview').click()
  const windows = button(page, 'Windows 11')
  await expect(windows).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  const bounds = () => windows.evaluate((node) => node.getBoundingClientRect().toJSON())
  const { x, y, width, height } = await bounds()
  const click = () => page.mouse.click(x + width / 2, y + height / 2)
  await click()
  await expect(button(page, 'Left')).toHaveAttribute('aria-pressed', 'true')
  await click()
  await expect(button(page, 'Left')).toHaveAttribute('aria-pressed', 'true')
  await expect(button(page, 'Windows 11')).toHaveAttribute('aria-pressed', 'true')
  await button(page, 'Off').click()
  await click()
  await expect(button(page, 'Off')).toHaveAttribute('aria-pressed', 'true')
  for (const mode of ['macOS', 'Clean', 'Windows 11']) {
    await button(page, mode).click()
    expect((await bounds()).y).toBeCloseTo(y, 0)
  }
})

test.describe('Desktop Resolution menu', () => {
  test.use({ hasTouch: true })
  for (const width of [320, 1440]) {
    test('selects by touch at ' + width, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 320 ? 568 : 900 })
      await serve(page, 2)
      await page.goto(direct + '?view=desktop-character-0')
      const trigger = page.getByRole('button', { name: /^Resolution,/ })
      await trigger.tap()
      const menu = page.getByRole('listbox', { name: 'Resolution' })
      await expect(menu.getByRole('option').first()).toHaveAttribute('aria-selected', 'true')
      const last = menu.getByRole('option').last()
      await expect(last).toBeInViewport({ ratio: 0.99 })
      await last.tap()
      await expect(trigger).toContainText('4K upscaled')
      await expect(menu).toBeHidden()
    })
  }
})

test('Desktop fitting preserves the clean file and the filtered sequence @critical', async ({
  page,
}) => {
  const requests = await serve(page, 6)
  await page.goto(direct + '?theme=Character&view=desktop-character-0')
  const view = page.locator('.detail')
  const resolution = view.getByRole('button', { name: /^Resolution,/ })
  const menu = page.getByRole('listbox', { name: 'Resolution' })
  await resolution.press('ArrowDown')
  await expect(menu.getByRole('option')).toHaveText([
    '2560 × 1440 · Original · PNG',
    '1920 × 1080 · Full HD · PNG',
    '3840 × 2160 · 4K upscaled · PNG',
  ])
  await page.keyboard.press('Escape')
  await expect(resolution).toBeFocused()
  await expect(view).toBeVisible()
  await resolution.click()
  await expect(menu).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(resolution).toContainText('Full HD')
  await view.getByRole('button', { name: 'Preview', exact: true }).click()
  await expect(view.getByRole('button', { name: 'Clean' })).toHaveAttribute('aria-pressed', 'true')
  await view.getByRole('button', { name: 'Windows 11' }).click()
  await expect(view.locator('.frame .folders')).toBeVisible()
  await view.getByRole('button', { name: 'Off', exact: true }).click()
  await expect(view.locator('.frame .folders')).toHaveCount(0)
  await view.getByLabel('Show taskbar').uncheck()
  await expect(view.locator('.frame .apps')).toHaveCount(0)
  await view.getByRole('button', { name: 'macOS' }).click()
  await view.getByLabel('Show Dock').check()
  await expect(view.locator('.frame .folders.right')).toBeVisible()
  await view.getByRole('button', { name: 'Left', exact: true }).click()
  await expect(view.locator('.frame .folders.right')).toHaveCount(0)
  await page.keyboard.press('ArrowRight')
  await expect(page).toHaveURL(/view=desktop-character-2$/)
  await expect(view.locator('.frame .mac .apps')).toBeVisible()
  expect(requests.some((p) => p.endsWith('.png'))).toBe(false)
  const { qhd, fullHd, uhd } = fixture.works[0].downloads
  for (const [index, file] of [qhd, fullHd, uhd!].entries()) {
    if (index === 0) await expect(resolution).toContainText('Original')
    await resolution.click()
    await menu.getByRole('option').nth(index).click()
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      view.getByRole('button', { name: 'Download', exact: true }).click(),
    ])
    const bytes = readFileSync(await download.path())
    expect(bytes.equals(readFileSync(join('fixtures/desktop', file.path)))).toBe(true)
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([file.width, file.height])
  }
  await view.getByRole('button', { name: 'Back to artwork' }).click()
  await view.getByRole('button', { name: 'Back to Desktop' }).click()
  await expect(page.locator('.tile')).toHaveCount(3)
})

test('Desktop viewer zoom, keyboard, swipe, focus and scroll return', async ({ page }) => {
  await serve(page, 14)
  await page.goto(direct)
  const tile = page.locator('.tile').nth(8)
  await tile.focus()
  await page.evaluate(() => document.fonts.ready)
  const top = await page.evaluate(() => scrollY)
  await tile.press('Enter')
  const view = page.locator('.detail')
  await view.getByRole('button', { name: 'Full screen' }).click()
  const modal = page.locator('dialog.fullscreen')
  await modal.getByRole('button', { name: 'Zoom in' }).click()
  await expect(modal.getByLabel('Fit image')).toHaveText('150%')
  await page.keyboard.press('ArrowRight')
  await expect(modal.getByLabel('Fit image')).toHaveText('100%')
  await page.keyboard.press('Escape')
  await expect(modal).toBeHidden()
  const slug = page.url()
  await view.locator('.frame').evaluate((el) => {
    for (const [type, clientX] of [
      ['touchstart', 275],
      ['touchmove', 75],
      ['touchend', 65],
    ] as const) {
      const touch = new Touch({ identifier: 1, target: el, clientX, clientY: 120 })
      el.dispatchEvent(
        new TouchEvent(type, {
          bubbles: true,
          touches: type === 'touchend' ? [] : [touch],
          changedTouches: [touch],
        }),
      )
    }
  })
  await expect(page).not.toHaveURL(slug)
  await page.goBack()
  await expect(tile).toBeFocused()
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(top)
})

test('Desktop unavailable original, damaged file, retry, withdrawal and missing UHD', async ({
  page,
}) => {
  await serve(page, 2)
  await page.goto(direct + '?view=desktop-scenery-1')
  const view = page.locator('.detail')
  await view.getByRole('button', { name: /^Resolution,/ }).click()
  const menu = page.getByRole('listbox', { name: 'Resolution' })
  await expect(menu.getByRole('option')).toHaveCount(2)
  await menu.getByRole('option').first().click()
  const original = fixture.works[1].downloads.qhd
  const path = '**/media/' + original.sha256 + '.png'
  const broken = readFileSync(join('fixtures/desktop', original.path))
  broken[broken.length - 1] ^= 1
  await page.route(path, (r) => r.fulfill({ contentType: 'image/png', body: broken }), { times: 1 })
  await page.route(
    path,
    async (r) => {
      await expect(view.getByRole('button', { name: /^Resolution,/ })).toBeDisabled()
      await r.fulfill({ status: 404 })
    },
    { times: 1 },
  )
  const downloads: string[] = []
  page.on('download', (d) => downloads.push(d.suggestedFilename()))
  await view.getByRole('button', { name: 'Download' }).click()
  const retry = view.getByRole('button', { name: 'Retry', exact: true })
  await retry.click()
  await expect(retry).toBeVisible()
  expect(downloads).toEqual([])
  await Promise.all([page.waitForEvent('download'), retry.click()])
  await page.route('**/desktop/catalog.json', (r) =>
    r.fulfill({ json: { schemaVersion: 1, revision: '2', editions: [] } }),
  )
  await view.getByRole('button', { name: 'Download' }).click()
  await expect(page.getByText('Artwork unavailable')).toBeVisible()
  expect(downloads).toHaveLength(1)
  await page.reload()
  await expect(page.getByText('Artwork unavailable')).toBeVisible()
})

test('Desktop share fallback omits filters, Saved keeps its own sequence across flag changes', async ({
  page,
}) => {
  await serve(page, 4)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { value: undefined })
    Object.defineProperty(navigator, 'clipboard', { value: undefined })
  })
  await page.goto(direct + '?theme=Character&view=desktop-character-0')
  const view = page.locator('.detail')
  await view.getByRole('button', { name: 'Share' }).click()
  await expect(page.locator('dialog[open] input')).toHaveValue(
    /#\/desktop\?view=desktop-character-0$/,
  )
  await page.keyboard.press('Escape')
  await view.getByLabel('Save to favorites').click()
  await view.getByRole('button', { name: 'Next artwork' }).click()
  await view.getByLabel('Save to favorites').click()
  await page.goto('./#/saved')
  await expect(page.locator('.on-saved')).toBeVisible()
  await expect(page.locator('.saved-wide a')).toHaveCount(0)
  await page.goto('./?desktop=true#/saved')
  const links = page.locator('.saved-wide a')
  await expect(links).toHaveCount(2)
  await links.first().click()
  await expect(page).toHaveURL(/view=desktop-character-2$/)
  await view.getByRole('button', { name: 'Next artwork' }).click()
  await expect(page).toHaveURL(/view=desktop-character-0$/)
  await view.getByLabel('Remove from Saved').click()
  await page.locator('[data-act=undo]').click()
  await view.getByRole('button', { name: 'Back to Saved' }).click()
  await expect(links).toHaveCount(2)
  await expect(links.first()).toBeFocused()
})

test('Desktop does not reuse the Hero order when the next viewer starts on a filtered card', async ({
  page,
}) => {
  await serve(page, 12)
  await page.goto(direct + '?theme=Scenery')
  await page.getByRole('button', { name: 'View artwork' }).click()
  await page.keyboard.press('ArrowRight')
  await expect(page).toHaveURL(/view=desktop-scenery-1$/)
  await page.getByRole('button', { name: 'Back to Desktop' }).click()
  await page.locator('.tile').first().click()
  await page.keyboard.press('ArrowRight')
  await expect(page).toHaveURL(/view=desktop-scenery-3$/)
})

const savedURL = './?desktop=true#/saved'
const preference = 'preferences.desktop.works.guest'
const desktopSlug = (i: number) => fixture.works[i % 2].slug + '-' + i
const mobileIds = artworks
  .filter((w) => w.size.height > w.size.width)
  .slice(-10)
  .map((w) => w.id)
async function mixedLibrary(page: Page, mobile: number, wide: number) {
  const saved = mobileIds.slice(0, mobile)
  const rows: (string | number)[] = []
  for (let i = 0; i < Math.max(mobile, wide); i++) {
    if (i < wide) rows.push(desktopSlug(i))
    if (i < mobile) rows.push(saved[mobile - i - 1])
  }
  await serve(page, Math.max(wide, 2))
  await seed(page, { saved, [preference]: rows })
  await page.goto(savedURL)
  await expect(page.locator('.formats span')).toHaveText([
    String(mobile + wide),
    String(mobile),
    String(wide),
  ])
}

for (const [mobile, wide] of [
  [9, 1],
  [5, 5],
  [1, 9],
  [10, 92],
]) {
  test('Mixed Saved geometry and counters @critical ' + mobile + '/' + wide, async ({ page }) => {
    await mixedLibrary(page, mobile, wide)
    const grid = page.locator('.mixed')
    await expect(grid.locator('article')).toHaveCount(mobile + wide)
    const order = await grid
      .locator('article')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-work')))
    for (const width of [320, 740, 741, 1024, 1440]) {
      await page.setViewportSize({ width, height: 800 })
      await expect(grid).toHaveAttribute('data-layout', width <= 740 ? 'masonry' : 'justified')
      await expect
        .poll(() =>
          grid.evaluate((el) => {
            const boxes = [...el.querySelectorAll('article')].map((c) => c.getBoundingClientRect())
            const parent = el.getBoundingClientRect()
            return (
              document.documentElement.scrollWidth <= innerWidth &&
              boxes.every(
                (r, i) =>
                  r.width > 110 &&
                  r.left >= parent.left - 1 &&
                  r.right <= parent.right + 1 &&
                  boxes
                    .slice(i + 1)
                    .every(
                      (n) =>
                        n.left >= r.right - 1 ||
                        r.left >= n.right - 1 ||
                        n.top >= r.bottom - 1 ||
                        r.top >= n.bottom - 1,
                    ),
              ) &&
              [...el.querySelectorAll('img')].every(
                (img) => getComputedStyle(img).objectFit === 'contain',
              )
            )
          }),
        )
        .toBe(true)
    }
    expect(
      await grid
        .locator('article')
        .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-work'))),
    ).toEqual(order)
    await page.locator('[data-format=desktop]').click()
    await expect(grid.locator('.saved-wide')).toHaveCount(wide)
    await expect(grid).toHaveAttribute('data-layout', 'landscape')
    await page.locator('[data-format=mobile]').click()
    await expect(page.locator('.library .grid article')).toHaveCount(mobile)
    await page.goBack()
    await expect(grid.locator('article')).toHaveCount(wide)
  })
}

test('Mixed Saved empty and single work', async ({ page }) => {
  await mixedLibrary(page, 0, 0)
  await expect(page.locator('.empty')).toContainText('Your favorites will appear here')
  await page.locator('[data-format=desktop]').click()
  await expect(page.locator('.empty')).toContainText('No desktop wallpapers saved')
  await mixedLibrary(page, 0, 1)
  await expect(page.locator('.mixed article')).toHaveCount(1)
})

for (const empty of ['desktop', 'mobile']) {
  test(
    'Saved hides empty filters for ' + empty + ' and preserves the library',
    async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 })
      await mixedLibrary(page, Number(empty === 'desktop'), Number(empty === 'mobile'))
      const filters = button(page, 'Filters')
      await expect(filters).toBeVisible()
      await page.locator('[data-format=' + empty + ']').click()
      await expect(filters).toHaveCount(0)
      await page.goto(savedURL + '?format=' + empty + '&panel=filters')
      await expect(page).not.toHaveURL(/panel=filters/)
      await expect(page.getByRole('dialog', { name: 'Filters' })).toBeHidden()
      await expect(page.locator('[data-format=' + empty + ']')).toHaveAttribute(
        'aria-pressed',
        'true',
      )
      await page.locator('[data-format=all]').click()
      await expect(page.locator('.mixed article')).toHaveCount(1)
      await filters.click()
      await expect(
        page.getByRole('region', { name: 'Filter options' }).getByRole('button').first(),
      ).toBeVisible()
      await button(page, 'Close filters').click()
      await expect(filters).toBeFocused()
    },
  )
}

test('Saved keeps an active filter visible and removable in the empty format', async ({ page }) => {
  await mixedLibrary(page, 0, 1)
  await button(page, 'Filters').click()
  await pickFilter(page, 'Theme', 'Character')
  await button(page, 'Show 1 artwork').click()
  await page.locator('[data-format=mobile]').click()
  await expect(page.getByText('Character', { exact: true })).toBeVisible()
  await expect(button(page, 'Filters')).toHaveCount(0)
  await button(page, 'Clear filters').click()
  await expect(page).not.toHaveURL(/theme=/)
  await expect(page.locator('.empty')).toContainText('No mobile wallpapers saved')
  await page.locator('[data-format=all]').click()
  await expect(page.locator('.mixed article')).toHaveCount(1)
})

test('Saved distinguishes an empty format from a query without results @critical', async ({
  page,
}) => {
  await mixedLibrary(page, 1, 1)
  const search = page.getByRole('searchbox')
  const select = button(page, 'Select')
  const all = button(page, 'Select all')
  const deselect = button(page, 'Deselect all')
  await search.fill('no-matches-056')
  await expect(page.locator('.empty')).toContainText('No matches')
  await expect(button(page, 'Filters')).toBeVisible()
  await select.click()
  await expect(all).toBeDisabled()
  await expect(deselect).toHaveCount(0)
  await expect(button(page, 'Cancel')).toHaveAttribute('title', 'Cancel')
  await search.fill('')
  await expect(page.locator('.mixed article')).toHaveCount(2)
  await select.click()
  await page.locator('.mixed .target').first().click()
  await expect(all).toBeEnabled()
  await all.click()
  await expect(deselect).toBeEnabled()
  await deselect.click()
  await expect(all).toBeEnabled()
  await button(page, 'Cancel').click()
  await page.locator('[data-format=desktop]').click()
  await select.click()
  await all.click()
  await expect(deselect).toBeEnabled()
})

test('Mixed Saved search, tab order and scrolled viewer return', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 752 })
  await mixedLibrary(page, 8, 8)
  const search = page.getByRole('searchbox')
  await search.fill(fixture.works[0].title)
  await expect(page.locator('.formats span')).toHaveText(['4', '0', '4'])
  await search.fill('')
  const links = page.locator('.mixed .target')
  await expect(links).toHaveCount(16)
  await links.first().focus()
  await page.keyboard.press('Tab')
  await expect(page.locator('.mixed .heart').first()).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(links.nth(1)).toBeFocused()
  await links.nth(10).evaluate((a) => a.scrollIntoView({ block: 'center', behavior: 'instant' }))
  const y = await page.evaluate(() => scrollY)
  await links.nth(10).click()
  await expect(page).toHaveURL(/view=desktop-scenery-5$/)
  await page.getByRole('button', { name: 'Next artwork' }).click()
  await expect(page).toHaveURL(/view=desktop-character-6$/)
  await page.getByRole('button', { name: 'Back to Saved' }).click()
  await expect(links.nth(10)).toBeFocused()
  await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(y, 0)
})

async function selectEverything(page: Page) {
  await button(page, 'Select').click()
  await button(page, 'Select all').click()
}

test('Mixed Saved files both formats together, moves, removes and reverts as a group @critical', async ({
  page,
}) => {
  await mixedLibrary(page, 2, 2)
  await selectEverything(page)
  await button(page, 'Add to folder').click()
  await page.getByRole('textbox', { name: 'Folder name' }).fill('Evening')
  await button(page, 'Save 4 artworks').click()
  await page.locator('.parts [href="#/saved?view=folders"]').click()
  const folder = page.locator('.folders a').filter({ hasText: 'Evening' })
  await expect(folder).toContainText('4')
  await folder.click()
  await page.reload()
  await expect(page.locator('.mixed article')).toHaveCount(4)
  await selectEverything(page)
  await button(page, 'Move').click()
  await page.getByRole('textbox', { name: 'Folder name' }).fill('Dawn')
  await button(page, 'Move 4 artworks').click()
  await expect(page.locator('.empty')).toContainText('This folder is empty')
  await button(page, 'Undo').click()
  await expect(page.locator('.mixed article')).toHaveCount(4)
  await selectEverything(page)
  await button(page, 'Remove').click()
  await expect(page.locator('.formats span')).toHaveText(['0', '0', '0'])
  await button(page, 'Undo').click()
  await expect(page.locator('.formats span')).toHaveText(['4', '2', '2'])
  await page.goto('./#/saved')
  await expect(page.locator('.formats')).toHaveCount(0)
  await expect(page.locator('.grid article')).toHaveCount(2)
  await page.locator('.grid .heart').first().click()
  await expect(page.locator('.grid article')).toHaveCount(1)
  await page.goto(savedURL)
  await expect(page.locator('.formats span')).toHaveText(['3', '1', '2'])
  await page.locator('.parts [href="#/saved?view=folders"]').click()
  await expect(folder).toContainText('3')
})

test('Mixed Saved synchronizes tabs and keeps newer changes on a stale Undo', async ({
  page,
  context,
}) => {
  await mixedLibrary(page, 1, 3)
  const other = await context.newPage()
  await serve(other, 3)
  await other.goto(savedURL)
  await expect(other.locator('.formats span')).toHaveText(['4', '1', '3'])
  const hearts = page.locator('.mixed .heart')
  await hearts.first().focus()
  await page.keyboard.press('Enter')
  await expect(hearts.first()).toBeFocused()
  await expect(other.locator('.formats span')).toHaveText(['3', '1', '2'])
  await other.locator('.saved-wide .heart').first().click()
  await expect(page.locator('.formats span')).toHaveText(['2', '1', '1'])
  await button(page, 'Undo').click()
  await expect(page.getByText('Newer changes kept', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.locator('.formats span')).toHaveText(['2', '1', '1'])
  await other.close()
})

test('Desktop approved release topics and description @critical', async ({ page }) => {
  const description = 'A quiet lake beneath the mountains.'
  await serve(page, 2, { description, themes: ['Nature', 'Fantasy'] })
  await page.goto(direct)
  await page.getByRole('button', { name: 'Filters' }).click()
  await pickFilter(page, 'Theme', 'Fantasy')
  await expect(page.locator('.tile')).toHaveCount(2)
  await page.locator('.tile').first().click()
  await expect(page.getByText(description, { exact: true })).toBeVisible()
  await expect(page.getByText('Nature · Fantasy', { exact: true })).toBeVisible()
})
