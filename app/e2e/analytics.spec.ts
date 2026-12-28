import { test, expect } from '@playwright/test'
test('consent, bounded event payloads, download and withdrawal @critical', async ({ page }) => {
  const events: { event: string; properties: Record<string, unknown> }[] = []
  const leaks: string[] = []
  await page.route('**/__measurement', (route) => {
    const request = route.request()
    if (request.headers().referer) leaks.push('referrer')
    events.push(request.postDataJSON())
    return route.fulfill({ status: 200, body: 'ok' })
  })
  await page.route('https://*.posthog.com/**', (r) => {
    leaks.push('network')
    return r.abort()
  })
  await page.goto('./?measurement=test&utm_source=x&utm_campaign=private-value#/home')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Decline').click()
  await page.reload()
  await expect(button('Privacy & analytics')).toBeVisible()
  await expect(button('Allow')).toHaveCount(0)
  expect(events).toHaveLength(0)
  await button('Privacy & analytics').click()
  await button('Allow').click()
  const count = (name: string) => events.filter((e) => e.event === 'ndv_' + name).length
  await expect.poll(() => count('page_view')).toBe(1)
  await page.locator('.dock a[href="#/gallery"]').click()
  const search = page.locator('input[data-act=search]').first()
  await search.fill('private-value')
  await search.press('Enter')
  await search.fill('')
  await expect.poll(() => count('page_view')).toBe(2)
  await page.locator('article[data-work] [id^=preview-]').first().click()
  await expect.poll(() => count('preview_view')).toBe(1)
  await page.locator('[data-act=jpg]').first().click()
  await expect.poll(() => count('download_handoff')).toBe(1)
  expect(count('download_requested')).toBe(1)
  expect(count('visit')).toBe(1)
  expect(events.every((e) => e.properties.source === 'x')).toBeTruthy()
  expect(JSON.stringify(events)).not.toContain('private-value')
  expect(leaks).toEqual([])
  await button('Privacy & analytics').click()
  await button('Exclude this browser').click()
  const before = events.length
  await page.reload()
  await expect(button('Privacy & analytics')).toBeVisible()
  await button('Privacy & analytics').click()
  await expect(page.getByText('Browser excluded.')).toBeVisible()
  expect(events).toHaveLength(before)
})

test('one session across tabs, withdrawal works with blocked ingestion @critical', async ({
  page,
  context,
}) => {
  const sent: string[] = []
  await context.route('**/__measurement', (r) => {
    sent.push(r.request().postDataJSON().event)
    return r.abort()
  })
  await page.goto('./?measurement=test#/home')
  await page.getByRole('button', { name: 'Allow', exact: true }).click()
  await expect.poll(() => sent.includes('ndv_page_view')).toBeTruthy()
  const second = await context.newPage()
  await second.goto('./?measurement=test#/gallery')
  await expect.poll(() => sent.filter((x) => x === 'ndv_page_view').length).toBe(2)
  expect(sent.filter((x) => x === 'ndv_visit')).toHaveLength(1)
  const settings = { name: 'Privacy & analytics', exact: true }
  await second.getByRole('button', settings).click()
  await second.getByRole('button', { name: 'Decline', exact: true }).click()
  await page.bringToFront()
  await page.getByRole('button', settings).click()
  await expect(page.getByText('Optional analytics off.')).toBeVisible()
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
  await page.locator('.dock a[href="#/gallery"]').click()
  await expect(page.locator('article[data-work]').first()).toBeVisible()
  expect(sent.filter((x) => x === 'ndv_page_view')).toHaveLength(2)
})
test('browser privacy preference prevents consent and tracking', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'globalPrivacyControl', { value: true }),
  )
  let requests = 0
  await page.route('**/__measurement', (r) => {
    requests++
    return r.abort()
  })
  await page.goto('./?measurement=test#/gallery')
  await page.getByRole('button', { name: 'Privacy & analytics' }).click()
  await expect(page.getByText('Analytics off by browser preference.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Allow', exact: true })).toHaveCount(0)
  expect(requests).toBe(0)
})

test('creator links are available without consent and respect opt-in @critical', async ({
  page,
  context,
}) => {
  const sent: string[] = []
  await context.route('**/__measurement', (r) => {
    sent.push(r.request().postDataJSON().event)
    return r.fulfill({ body: 'ok' })
  })
  await context.route(/^https:\/\/(x\.com|www\.patreon\.com)\//, (r) =>
    r.fulfill({ contentType: 'text/html', body: 'Profile' }),
  )
  await page.goto('./?measurement=test#/home')
  const group = page.getByRole('region', { name: 'More from NeuroDreams' })
  const profiles = [
    ['Follow on X', 'https://x.com/NeuroDreamsMG', 'ndv_outbound_x'],
    ['Patreon', 'https://www.patreon.com/cw/NeuroDreams', 'ndv_outbound_patreon'],
  ]
  await page.getByRole('button', { name: 'Decline', exact: true }).click()
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    await expect(group).toHaveCount(1)
    for (const [name, url] of profiles) {
      const link = group.getByRole('link', { name, exact: true })
      await expect(link).toHaveAttribute('href', url)
      await expect(link).toHaveAttribute('target', '_blank')
      await expect(link).toHaveAttribute('rel', /noreferrer/)
      expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44)
    }
    expect(await group.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
  const open = async (name: string) => {
    const popup = context.waitForEvent('page')
    await group.getByRole('link', { name, exact: true }).click()
    await (await popup).close()
  }
  await open('Patreon')
  expect(sent).toHaveLength(0)
  await page.getByRole('button', { name: 'Privacy & analytics' }).click()
  await page.getByRole('button', { name: 'Allow', exact: true }).click()
  await expect.poll(() => sent.includes('ndv_visit')).toBe(true)
  for (const [name, , event] of profiles) {
    await open(name)
    await expect.poll(() => sent.filter((x) => x === event).length).toBe(1)
  }
  await page.locator('.dock a[href="#/gallery"]').click()
  await expect(page.locator('article[data-work]').first()).toBeVisible()
  await expect(group).toHaveCount(1)
  await page.locator('article[data-work] [id^=preview-]').first().click()
  await expect(page.locator('[data-act=jpg]')).toBeVisible()
  await expect(group).toHaveCount(0)
})

test('creator links in the published catalog at desktop and mobile sizes', async ({ page }) => {
  for (const [width, height] of [
    [1440, 1040],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height })
    await page.goto('http://127.0.0.1:4189/neuro-dreams-verse/#/home')
    const group = page.getByRole('region', { name: 'More from NeuroDreams' })
    await expect(group).toBeVisible()
    await group.evaluate(async (element) => {
      await document.fonts.ready
      element.scrollIntoView({ block: 'center', behavior: 'instant' })
      await Promise.all(
        [...document.querySelectorAll<HTMLImageElement>('.further img')].map((img) => {
          img.loading = 'eager'
          return img.decode()
        }),
      )
    })
    await expect(group).toBeInViewport({ ratio: 1 })
    await page.screenshot({
      path: 'test-results/creator-links-' + width + '.jpg',
      quality: 94,
      animations: 'disabled',
    })
  }
})
