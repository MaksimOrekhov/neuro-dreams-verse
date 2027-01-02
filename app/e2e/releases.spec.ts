import { checkGallery, expandGallery } from './helpers'
import { test, expect } from '@playwright/test'
import { publicCatalog } from '../src/content/publicCatalog'
import type { Edition } from '../src/content/live'
import editions from '../src/content/published.json' with { type: 'json' }

test.use({ baseURL: 'http://127.0.0.1:4189/neuro-dreams-verse/' })
const live = publicCatalog(editions as Edition[])

test('public gallery contains only published editions @critical', async ({ page }) => {
  await page.goto('./#/collections')
  await expect(page.locator('.exhibit a[href^="#/collections/"]')).toHaveCount(live.releases.length)
  await page.goto('./#/wallpapers')
  await checkGallery(page, live.works)
  await page.goto('./#/home')
  await expect(page.locator('.series-row .exhibit a')).toHaveCount(
    Math.min(2, live.releases.length),
  )
  await expect(page.locator('.series-row .exhibit a').first()).toHaveAttribute(
    'href',
    '#/collections/' +
      [...live.releases].sort(
        (a, b) => b.publishedAt.localeCompare(a.publishedAt) || b.number - a.number,
      )[0].slug,
  )
})

test('pilot is retired from search and the deployment receipt', async ({ page, request }) => {
  const index = await (await request.get('./revision.json')).json()
  expect(index.releases.map((r: { release: string }) => r.release)).not.toContain('winter-watch')
  await page.goto('./#/wallpapers?q=Holly%20Archer')
  await expect(page.locator('.empty')).toBeVisible()
  await expect(page.locator('.grid article')).toHaveCount(0)
})

for (const release of live.releases) {
  test('published release ' + release.slug + ' @critical', async ({ page }) => {
    await page.goto('./#/collections')
    await page.locator('a[href="#/collections/' + release.slug + '"]').click()
    await expect(page.locator('h1')).toHaveText(release.title)
    const tiles = page.locator('.grid').first().locator('article .target')
    await expect(tiles).toHaveCount(release.members.length)
    const cover = live.works.find((w) => w.id === release.cover)!
    await page.locator('#preview-' + cover.id).click()
    await expect(page.locator('.editor [data-act=jpg]')).toBeEnabled()
    await page.reload()
    await expect(page.locator('.editor h1')).toHaveText(cover.title)
    await expect(page.locator('.editor a[download]')).toHaveAttribute(
      'href',
      cover.variants.download.url,
    )
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  })
}

test('the shipped revision includes the real public catalog and resolves search', async ({
  page,
  request,
}) => {
  const index = await (await request.get('./revision.json')).json()
  const releases = live.releases
  expect(index.releases.map((r: { release: string }) => r.release)).toEqual(
    releases.map((r) => r.id),
  )
  for (const release of releases) {
    const work = live.works.find((w) => w.id === release.cover)!
    await page.goto('./#/wallpapers?q=' + encodeURIComponent(work.title))
    await expect(page.locator('#open-' + work.id)).toBeVisible()
    await page.goto('./#/wallpapers?art=' + work.slug)
    await expect(page.locator('.editor h1')).toHaveText(work.title)
    await expect(page.locator('.editor a[download]')).toHaveAttribute(
      'href',
      work.variants.download.url,
    )
  }
})

test('published covers and preview at narrow and wide sizes @critical', async ({ page }) => {
  const release =
    live.releases.find((r) => r.slug === 'steel-flame-and-sunlight') ?? live.releases.at(-1)!
  const cover = live.works.find((w) => w.id === release.cover)!
  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 900 })
    await page.goto('./#/collections')
    const series = page.locator('.exhibit').filter({
      has: page.getByRole('link', { name: 'View collection ' + release.title, exact: true }),
    })
    const coverURLs = Object.values(cover.variants).map((variant) => variant.url)
    const image = series.locator('.stack img').first()
    await image.scrollIntoViewIfNeeded()
    await expect.poll(() => image.getAttribute('src')).toEqual(expect.stringMatching(/\.webp$/))
    expect(coverURLs).toContain(await image.getAttribute('src'))
    await expect
      .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0)
    await page
      .getByRole('navigation', { name: 'Main', exact: true })
      .getByRole('link', { name: 'Home', exact: true })
      .click()
    const newest = [...live.releases].sort(
      (a, b) => b.publishedAt.localeCompare(a.publishedAt) || b.number - a.number,
    )[0]
    const latestCover = live.works.find((w) => w.id === newest.cover)!
    const latestImage = page.locator('.series-row .stack img').first()
    await latestImage.scrollIntoViewIfNeeded()
    expect(Object.values(latestCover.variants).map((v) => v.url)).toContain(
      await latestImage.getAttribute('src'),
    )
    await expect(page.locator('.deck h1')).toBeVisible()
    await page.goto('./#/collections/' + release.slug)
    await page.locator('.grid article [id^="preview-"]').first().click()
    const dialog = page.locator('.editor')
    const next = dialog.locator('[data-act=next]')
    let top
    const tints = new Set()
    for (let n = 0; n < release.members.length; n++) {
      await expect(dialog.locator('[data-act=jpg]')).toBeEnabled()
      const y = await dialog.locator('.modes').evaluate((el) => el.getBoundingClientRect().top)
      if (top === undefined) top = y
      expect(Math.abs(top - y)).toBeLessThan(1)
      tints.add(
        await page
          .locator('.world')
          .evaluate((el) => getComputedStyle(el).getPropertyValue('--light')),
      )
      if (n + 1 < release.members.length) {
        const title = await dialog.locator('h1').innerText()
        await next.click()
        await expect(dialog.locator('h1')).not.toHaveText(title)
      }
    }
    if (release.slug === 'steel-flame-and-sunlight') expect(tints.size).toBe(4)
    await dialog.getByRole('button', { name: 'Back from preview' }).click()
    await expect(dialog).toHaveCount(0)
  }
})

for (const width of [390, 1440])
  test('daily deck wraps independently of Gallery at ' + width, async ({ page }) => {
    test.skip(live.works.length < 2, 'Requires at least two public works')
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await page.goto('./#/home')
    const deck = page.locator('.deck')
    const size = Math.min(live.works.length, 12)
    await expect(deck.locator('.position')).toHaveAttribute(
      'aria-description',
      'Slide 1 of ' + size,
    )
    const ids = new Set<number>()
    for (let i = 0; i < size; i++) {
      await expect(deck).toHaveAttribute('data-slide', String(i + 1))
      expect(await deck.locator('.seat').count()).toBeLessThanOrEqual(7)
      ids.add(Number(await deck.locator('[data-current=true]').getAttribute('data-card')))
      await deck.locator('[data-act=next]').click()
    }
    expect(ids.size).toBe(size)
    await expect(deck).toHaveAttribute('data-slide', '1')
    await deck.locator('[data-act=prev]').focus()
    await page.keyboard.press('ArrowLeft')
    await expect(deck).toHaveAttribute('data-slide', String(size))
    await deck.locator('#deck-preview').click()
    await page.locator('.editor [data-act=next]').click()
    await expect(page.locator('.editor h1')).toHaveText(
      live.works.find((w) => w.id === [...ids][0])!.title,
    )
    await page.locator('.editor [data-act=back]').click()
    await expect(deck).toHaveAttribute('data-slide', '1')
    const fan = deck.locator('[data-deck]')
    const pointer = { pointerId: 7, isPrimary: true, pointerType: 'touch', clientY: 150, button: 0 }
    await fan.dispatchEvent('pointerdown', { ...pointer, clientX: 270 })
    await fan.dispatchEvent('pointermove', { ...pointer, clientX: 70 })
    await fan.dispatchEvent('pointerup', { ...pointer, clientX: 70 })
    await expect(deck).toHaveAttribute('data-slide', '2')
    const outside = live.works.find((w) => !ids.has(w.id))
    if (outside) {
      await page.goto('./#/wallpapers')
      await expandGallery(page)
      await page.locator('#preview-' + outside.id).click()
      await expect(page.locator('.editor h1')).toHaveText(outside.title)
    }
  })

test('UTC midnight waits for re-entry and leaves the current deck stable', async ({ page }) => {
  test.skip(live.works.length <= 12, 'Rotation requires a spare work')
  const before = new Date('2026-12-28T23:59:59Z')
  await page.clock.setFixedTime(before)
  await page.goto('./#/home')
  const deck = page.locator('.deck')
  async function cycle() {
    await expect(deck).toHaveAttribute('data-slide', '1')
    return deck.evaluate(async (root) => {
      const ids = []
      const next = root.querySelector<HTMLButtonElement>('[data-act=next]')!
      for (let i = 0; i < 12; i++) {
        ids.push(root.querySelector<HTMLElement>('[data-current=true]')!.dataset.card)
        next.click()
        await Promise.resolve()
      }
      return ids
    })
  }
  const first = await cycle()
  await page.reload()
  expect(await cycle()).toEqual(first)
  await page.clock.setFixedTime(new Date('2026-12-29T00:00:01Z'))
  expect(await cycle()).toEqual(first)
  await page.goto('./#/gallery')
  await expect(page.locator('.deck')).toHaveCount(0)
  await page.goto('./#/home')
  expect(new Set(await cycle())).not.toEqual(new Set(first))
})
