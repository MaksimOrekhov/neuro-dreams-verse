import { test, expect } from '@playwright/test'
import { ready, seed } from './helpers'

test.use({ reducedMotion: 'no-preference' })

for (const width of [320, 1366]) {
  test('hero controls stay fixed and title never disappears at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('./#/home')
    await ready(page)
    await page.getByTitle('Pause slideshow').click()
    const result = await page.evaluate(async () => {
      const anchors = ['.deck .pager', '.deck .actions', '.deck #deck-preview']
      const position = () =>
        anchors.flatMap((selector) => {
          const { x, y } = document.querySelector(selector)!.getBoundingClientRect()
          return [x, y]
        })
      const start = position()
      let shift = 0
      let minOpacity = 1
      const seen = new Set<string>()
      for (let slide = 0; slide < 4; slide++) {
        document.querySelector<HTMLButtonElement>('.deck [data-act="next"]')!.click()
        const until = performance.now() + 500
        do {
          await new Promise((resolve) => requestAnimationFrame(resolve))
          shift = Math.max(shift, ...position().map((n, i) => Math.abs(n - start[i])))
          const titles = [...document.querySelectorAll('h1 .reveal')].filter((el) =>
            el.textContent?.trim(),
          )
          const opacity = titles.reduce((sum, el) => sum + Number(getComputedStyle(el).opacity), 0)
          minOpacity = Math.min(minOpacity, opacity)
        } while (performance.now() < until)
        seen.add(document.querySelector('h1')!.textContent!)
      }
      return { shift, minOpacity, titles: seen.size }
    })
    expect(result.shift).toBeLessThan(1)
    expect(result.minOpacity).toBeGreaterThan(0.5)
    expect(result.titles).toBe(4)
  })
}

test('rapid Saved and Recent transitions never stack old and new cards', async ({ page }) => {
  await seed(page, { saved: [0, 1], recent: [6] })
  await page.goto('./#/favorites')
  await ready(page)
  const errors = await page.evaluate(async () => {
    const tabs = document.querySelectorAll<HTMLAnchorElement>(
      '.parts a[href$="/saved"], .parts a[href$="view=recent"]',
    )
    const failures: string[] = []
    for (let i = 0; i < 16; i++) {
      const target = i % 2 === 0 ? 1 : 0
      tabs[target].click()
      for (let frame = 0; frame < 4; frame++) {
        await new Promise((resolve) => requestAnimationFrame(resolve))
        const cards = [...document.querySelectorAll('.grid article')]
        const expected = tabs[1].getAttribute('aria-current') === 'page' ? 1 : 2
        if (cards.length !== expected) failures.push('unexpected card count ' + cards.length)
        if (cards.length === 2) {
          const [a, b] = cards.map((el) => el.getBoundingClientRect())
          if (a.right > b.left + 1 && a.bottom > b.top + 1) failures.push('overlap')
        }
      }
      if (tabs[target].getAttribute('aria-current') !== 'page') failures.push('wrong tab')
    }
    return failures
  })
  expect(errors).toEqual([])
  await expect(page.locator('.grid article')).toHaveCount(2)
})

test('deck starts every five seconds, suspends outside the viewport and remembers manual pause @critical', async ({
  page,
}) => {
  const deck = page.locator('.deck')
  await page.clock.install({ time: new Date('2026-12-27T09:41:00Z') })
  await page.clock.pauseAt(new Date('2026-12-27T09:41:01Z'))
  await page.goto('./#/home')
  await expect(deck).toHaveAttribute('data-autoplay', 'running')
  await expect(deck).toHaveAttribute('data-interval', '5000')
  await page.clock.runFor(4999)
  await expect(deck).toHaveAttribute('data-slide', '1')
  await page.clock.runFor(560)
  await expect(deck).toHaveAttribute('data-slide', '2')
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await expect(deck).toHaveAttribute('data-autoplay', 'offscreen')
  await page.clock.runFor(11000)
  await expect(deck).toHaveAttribute('data-slide', '2')
  await page.evaluate(() => window.scrollTo(0, 0))
  await expect(deck).toHaveAttribute('data-autoplay', 'running')
  await page.getByTitle('Pause slideshow').click()
  await page.reload()
  await expect(deck).toHaveAttribute('data-autoplay', 'paused')
  await page.clock.runFor(6000)
  await expect(deck).toHaveAttribute('data-slide', '1')
  await page.getByTitle('Start slideshow').click()
  await expect(deck).toHaveAttribute('data-autoplay', 'running')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(deck).toHaveAttribute('data-autoplay', 'reduced')
  await page.clock.runFor(6000)
  await expect(deck).toHaveAttribute('data-slide', '1')
})

test('hover halves the shading of a side card at rest', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('./#/home')
  await page.getByTitle('Pause slideshow').click()
  const seat = page.locator('.seat[data-current=true] + .seat')
  const opacity = () => seat.locator('.veil').evaluate((el) => Number(getComputedStyle(el).opacity))
  await expect.poll(opacity).toBeCloseTo(0.22, 2)
  await seat.hover()
  await expect.poll(opacity).toBeCloseTo(0.11, 2)
})

test('Embla snaps across the loop, accepts rapid arrows and restores focus @critical', async ({
  page,
}) => {
  await page.goto('./#/home')
  const deck = page.locator('.deck')
  await page.getByTitle('Pause slideshow').click()
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await expect
      .poll(() =>
        deck.locator('.snap-track').evaluate((track) => {
          const first = track.firstElementChild as HTMLElement
          return [(track as HTMLElement).offsetLeft, first.offsetLeft, first.offsetWidth > 0]
        }),
      )
      .toEqual([0, 0, true])
  }
  const first = await deck.locator('[data-current=true]').getAttribute('data-card')
  const count = await deck.locator('.snap-track > span').count()
  expect(count).toBeGreaterThan(2)
  await deck.locator('[data-act=prev]').click()
  await expect(deck).toHaveAttribute('data-slide', String(count))
  await expect(deck).not.toHaveClass(/running/)
  await deck.locator('[data-current=true]').focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(deck).toHaveAttribute('data-slide', '2')
  await expect(deck).not.toHaveClass(/running/)
  await expect(deck.locator('[data-current=true]')).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(deck.locator('[data-current=true]')).toHaveAttribute('data-card', first!)
  await expect(deck).not.toHaveClass(/running/)
  await expect(deck.locator('.seat')).toHaveCount(Math.min(7, count))
})

test('Embla handles native touch without opening the artwork', async ({ page, context }) => {
  await page.goto('./#/home')
  const deck = page.locator('.deck')
  await page.getByTitle('Pause slideshow').click()
  const card = deck.locator('[data-current=true]')
  await card.waitFor()
  await expect(card).toBeVisible()
  const { x, y, width, height } = (await card.boundingBox())!
  const session = await context.newCDPSession(page)
  const point = (fraction: number) => [{ x: x + width * fraction, y: y + height / 2, id: 1 }]
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(0.8) })
  for (const fraction of [0.65, 0.45, 0.25, 0.12])
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: point(fraction),
    })
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect(deck).toHaveAttribute('data-slide', '2')
  await expect(deck).not.toHaveClass(/running/)
  await expect(page).toHaveURL(/#\/home$/)
})
