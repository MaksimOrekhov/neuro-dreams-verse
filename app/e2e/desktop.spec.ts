import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import fixture from '../fixtures/desktop/edition.json' with { type: 'json' }
import type { DesktopWork } from '../src/desktopContract'

async function serve(page: Page, size: number) {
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
  const release = { ...fixture.release, members: works.map((w) => w.id) }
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
      await page.getByLabel('Resolution').selectOption('4K')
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
  await page.getByLabel('Theme').selectOption('Character')
  await page.getByLabel('Color').selectOption('Red')
  await page.getByLabel('Ratio').selectOption('16:9')
  await page.getByLabel('Resolution').selectOption('4K')
  await expect(page.locator('.tile')).toHaveCount(1)
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await page.getByRole('button', { name: 'Compact layout' }).click()
  await page.getByLabel('Sort wallpapers').selectOption('oldest')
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

test('Desktop fitting preserves the clean file and the filtered sequence @critical', async ({
  page,
}) => {
  const requests = await serve(page, 6)
  await page.goto(direct + '?theme=Character&view=desktop-character-0')
  const view = page.locator('.detail')
  const resolution = view.getByLabel('Resolution')
  await expect(resolution.locator('option')).toHaveText([
    '2560 × 1440 · Original · PNG',
    '1920 × 1080 · Full HD · PNG',
    '3840 × 2160 · 4K upscaled · PNG',
  ])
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
    await resolution.selectOption({ index })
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
  await expect(view.getByLabel('Resolution').locator('option')).toHaveCount(2)
  const original = fixture.works[1].downloads.qhd
  const path = '**/media/' + original.sha256 + '.png'
  const broken = readFileSync(join('fixtures/desktop', original.path))
  broken[broken.length - 1] ^= 1
  await page.route(path, (r) => r.fulfill({ contentType: 'image/png', body: broken }), { times: 1 })
  await page.route(path, (r) => r.fulfill({ status: 404 }), { times: 1 })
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
