import { test, expect, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { live } from '../src/content/live'
import { button, ready, verifyOriginal } from './helpers'
const base = 'http://127.0.0.1:4188/'
const files = new Map<string, string>()
function fixture(extra = false) {
  const catalog = structuredClone(live)
  if (extra) {
    const work = {
      ...structuredClone(catalog.works.at(-1)!),
      id: 10101,
      slug: 'polar-light',
      title: 'Polar Light',
    }
    catalog.works.push(work)
    catalog.releases.push({
      ...catalog.releases.at(-1)!,
      id: 'Polar_X',
      number: 6,
      slug: 'polar',
      title: 'Polar',
      cover: 10101,
      members: [10101],
    })
  }
  for (const work of catalog.works)
    for (const [role, file] of Object.entries(work.variants)) {
      const key = createHash('sha256').update(file.url).digest('hex')
      const url = '/media/v1/' + [work.id, role, file.version, key].join('-') + '.webp'
      files.set(url, resolve('public', file.url))
      file.url = url
    }
  return { schemaVersion: 1, revision: extra ? '2' : '1', catalog }
}
async function mock(page: Page, extra = false) {
  const state = {
    data: fixture(extra),
    offline: false,
    broken: false,
    requests: [] as (string | undefined)[],
    downloads: 0,
  }
  await page.route('**/api/v1/catalog', (route) => {
    const etag = '"v' + state.data.revision + '"'
    const tag = route.request().headers()['if-none-match']
    state.requests.push(tag)
    if (state.offline) return route.fulfill({ status: 503 })
    // WebKit's interception protocol rejects all 3xx mock responses.
    if (tag === etag && page.context().browser()?.browserType().name() !== 'webkit')
      return route.fulfill({ status: 304, headers: { etag } })
    return route.fulfill({ json: state.data, headers: { etag } })
  })
  await page.route('**/media/v1/**', (route) => {
    const url = new URL(route.request().url()).pathname
    if (url.includes('-download-')) state.downloads++
    if (state.broken) return route.fulfill({ status: 503 })
    const path = files.get(url)
    return path ? route.fulfill({ path, contentType: 'image/webp' }) : route.abort()
  })
  return state
}
const refresh = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')))
const note = (page: Page) => page.locator('.catalog-note')
async function retry(page: Page) {
  await note(page).getByRole('button').click()
  await expect(note(page)).toHaveCount(0)
}
async function folder(page: Page, name: string) {
  for (const label of ['Select', 'Select all', 'Add to folder']) await button(page, label).click()
  await page.getByLabel('Folder name').fill(name)
  await button(page, 'Create').click()
  await expect(page).toHaveURL(/view=/)
}
test('production gallery never contacts backend @critical', async ({ page }) => {
  const requests: string[] = []
  page.on('request', (r) => {
    if (/\/(api|health)\/|\/media\/v1\//.test(r.url())) requests.push(r.url())
  })
  for (const path of [
    'home',
    'wallpapers',
    'collections',
    'collections/winter-watch',
    'favorites',
    'wallpapers?art=holly-archer',
  ]) {
    await page.goto('./#/' + path)
    await ready(page)
  }
  await expect(page.locator('dialog .primary')).toBeEnabled()
  expect(requests).toEqual([])
})
test('conditional cache, real refresh, malformed cache and API-only direct entry @critical', async ({
  page,
}) => {
  const state = await mock(page)
  await page.goto(base + '#/wallpapers?theme=myth&q=polar')
  await expect(page.locator('.empty')).toBeVisible()
  state.offline = true
  await refresh(page)
  await expect(note(page)).toBeVisible()
  state.offline = false
  state.data = fixture(true)
  await retry(page)
  await button(page, 'Myth Polar Light').click()
  await expect(page.locator('dialog h2')).toHaveText('Polar Light')
  await page.reload()
  await expect(page.locator('dialog h2')).toHaveText('Polar Light')
  expect(state.requests.at(-1)).toBe('"v2"')
  await page.goBack()
  await expect(page.locator('dialog')).toHaveCount(0)
  await page.goForward()
  await expect(page.locator('dialog h2')).toHaveText('Polar Light')
  await page.evaluate(
    () =>
      new Promise<void>((done, reject) => {
        const open = indexedDB.open('ndv.public')
        open.onsuccess = () => {
          const tx = open.result.transaction('snapshots', 'readwrite')
          const store = tx.objectStore('snapshots')
          const keys = store.getAllKeys()
          keys.onsuccess = () => {
            for (const key of keys.result) store.put({ body: '{' }, key)
          }
          tx.oncomplete = () => {
            open.result.close()
            done()
          }
          tx.onabort = () => reject(tx.error)
        }
      }),
  )
  await page.reload()
  await expect(page.locator('dialog h2')).toHaveText('Polar Light')
  expect(state.requests.at(-1)).toBeUndefined()
})
test('two tabs retain API-only folder, bookmark and downloads without an offline snapshot @critical', async ({
  page,
  context,
}) => {
  test.setTimeout(60000)
  const a = await mock(page, true)
  const other = await context.newPage()
  const b = await mock(other, true)
  b.offline = b.broken = true
  await other.goto(base + '#/wallpapers')
  await expect(note(other)).toBeVisible()
  await page.goto(base + '#/collections/polar')
  await button(page, 'Save collection').click()
  await button(page, 'Myth Polar Light').click()
  await page.locator('dialog .favorite').click()
  await Promise.all([page.waitForEvent('download'), page.locator('dialog .primary').click()])
  await button(page, 'Close preview').click()
  await expect(page.locator('dialog')).toHaveCount(0)
  await page.goto(base + '#/favorites')
  await folder(page, 'Polar')
  await button(other, 'Save Moonveil').click()
  await other.goto(base + '#/favorites')
  await folder(other, 'Offline')
  await other.evaluate(
    () =>
      new Promise<void>((done, reject) => {
        const del = indexedDB.deleteDatabase('ndv.public')
        del.onsuccess = () => done()
        del.onerror = () => reject(del.error)
      }),
  )
  a.offline = a.broken = true
  await page.goto(base + '#/collections/polar?art=polar-light')
  await Promise.all([other.reload(), page.reload()])
  await expect(note(page)).toContainText('temporarily unavailable')
  await expect(note(other)).toBeVisible()
  await expect(page).toHaveURL(/polar\?art=polar-light/)
  const read = () =>
    other.evaluate(() =>
      ['saved', 'folders', 'collections', 'recent', 'requests'].map((k) =>
        JSON.parse(localStorage['ndv.' + k]),
      ),
    )
  const before = await read()
  expect(before[0]).toEqual([10101, 0])
  expect(before[1].map((f: { ids: number[] }) => f.ids)).toEqual([[10101], [0]])
  expect(before[2]).toEqual(['Polar_X'])
  expect(before[3]).toContain(10101)
  expect(before[4][0].id).toBe(10101)
  a.offline = a.broken = b.offline = b.broken = false
  await retry(page)
  await retry(other)
  await expect(page.locator('dialog h2')).toHaveText('Polar Light')
  expect(await read()).toEqual(before)
  await other.goto(base + '#/favorites?view=downloads')
  await expect(other.locator('.request-log')).toContainText('Polar Light')
})
test('API preview ratios, screens, failed export and original retry @critical', async ({
  page,
}) => {
  const state = await mock(page)
  await page.goto(base + '#/wallpapers?art=holly-archer')
  const dialog = page.locator('dialog')
  const action = dialog.locator('.primary')
  await expect(action).toBeEnabled()
  expect(state.downloads).toBe(0)
  for (const name of ['Clean', 'Home', 'Lock'])
    await dialog.getByRole('button', { name, exact: true }).click()
  for (const [ratio, width] of [
    [20, 979],
    [16, 1224],
    [18, 1088],
    [19.5, 1004],
  ]) {
    await button(page, '9:' + ratio).click()
    await expect(action).toContainText(width + ' × 2176')
  }
  state.broken = true
  await action.click()
  await expect(dialog).toContainText('Could not create')
  expect(await page.evaluate(() => localStorage.getItem('ndv.requests'))).toBeNull()
  state.broken = false
  await verifyOriginal(page, 'Holly Archer', 'public/media/holly-archer-v1-download.webp')
  await page.reload()
  await expect(action).toBeEnabled()
  await Promise.all([page.waitForEvent('download'), action.click()])
  expect(
    await page.evaluate(() =>
      JSON.parse(localStorage['ndv.requests']).map((r: { format: string }) => r.format),
    ),
  ).toEqual(['JPG', 'WebP'])
})
for (const width of [320, 390, 768, 1440])
  test('static and API parity at ' + width, async ({ page, context }, info) => {
    test.setTimeout(65000)
    const api = await context.newPage()
    const state = await mock(api)
    for (const tab of [page, api])
      await tab.setViewportSize({ width, height: width === 320 ? 568 : width === 390 ? 844 : 900 })
    const routes = [
      'home',
      'wallpapers',
      'collections',
      'collections/winter-watch',
      'favorites',
      'favorites?view=recent',
      'favorites?view=downloads',
      'wallpapers?q=moon&theme=celestial',
      'wallpapers?art=holly-archer',
    ]
    for (const path of routes) {
      const capture = async (tab: Page, root: string) => {
        await tab.goto(root + '?scenario=' + routes.indexOf(path) + '#/' + path)
        await ready(tab)
        if (path.includes('art=')) await expect(tab.locator('dialog .primary')).toBeEnabled()
        expect(await tab.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width,
        )
        return tab.screenshot({ animations: 'disabled', caret: 'hide' })
      }
      const [a, b] = await Promise.all([capture(page, './'), capture(api, base)])
      if (path === 'home') await info.attach('home-' + width, { body: b, contentType: 'image/png' })
      if (!a.equals(b)) {
        const difference = await page.evaluate(
          async (images) => {
            const [x, y] = await Promise.all(
              images.map(async (src) => {
                const img = new Image()
                img.src = 'data:image/png;base64,' + src
                await img.decode()
                const canvas = document.createElement('canvas')
                canvas.width = img.width
                canvas.height = img.height
                const c = canvas.getContext('2d')!
                c.drawImage(img, 0, 0)
                return c.getImageData(0, 0, img.width, img.height).data
              }),
            )
            return x.reduce((n, v, i) => n + Number(Math.abs(v - y[i]) > 30), 0) / x.length
          },
          [a.toString('base64'), b.toString('base64')],
        )
        expect(difference, path).toBeLessThan(0.0005)
      }
    }
    expect(state.downloads).toBe(0)
  })
test('loading, fallback and Retry keep focus and URL without IndexedDB', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, 'indexedDB', {
      get() {
        throw new Error('Unavailable')
      },
    }),
  )
  const state = await mock(page)
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(
    '**/api/v1/catalog',
    async (route) => {
      await gate
      await route.fulfill({ status: 503 })
    },
    { times: 1 },
  )
  await page.goto(base + '#/collections/winter-watch', { waitUntil: 'commit' })
  await expect(page.locator('.catalog-loading')).toBeVisible()
  await expect(page.locator('.cover')).toHaveCount(0)
  release()
  await expect(note(page)).toBeVisible()
  await expect(page.locator('.cover img')).toHaveAttribute('src', /^\.\//)
  await note(page).getByRole('button').press('Enter')
  await expect(page.locator('.cover img')).toHaveAttribute('src', /^\/media\/v1\//)
  await expect(page.locator('main')).toBeFocused()
  expect(state.requests.length).toBe(1)
})
test('fallback edits keep unavailable members through reload, Retry and Undo', async ({ page }) => {
  const state = await mock(page, true)
  await page.goto(base + '#/collections/polar')
  await button(page, 'Save collection').click()
  await button(page, 'Save Polar Light').click()
  await page.goto(base + '#/favorites')
  await folder(page, 'Polar')
  state.offline = state.broken = true
  await page.reload()
  await expect(note(page)).toBeVisible()
  await expect(page.locator('.empty')).toContainText('temporarily unavailable')
  await page.goto(base + '#/wallpapers')
  await button(page, 'Save Moonveil').click()
  await page.goto(base + '#/favorites')
  for (const name of ['Select', 'Select all', 'Add to folder']) await button(page, name).click()
  await page.locator('.targets button').click()
  await page.reload()
  await expect(note(page)).toBeVisible()
  await expect(page.locator('.grid article')).toHaveCount(1)
  const ids = () => page.evaluate(() => JSON.parse(localStorage['ndv.folders'])[0].ids)
  expect(await ids()).toEqual([10101, 0])
  await button(page, 'Save Moonveil').click()
  await expect(button(page, 'Undo')).toBeVisible()
  state.offline = state.broken = false
  await retry(page)
  await button(page, 'Undo').click()
  await expect(page.locator('.grid article')).toHaveCount(2)
  expect(await ids()).toEqual([10101, 0])
  await expect(page.locator('.pins')).toContainText('Polar')
})
test('unavailable image can retry the exact server URL', async ({ page }) => {
  const state = await mock(page)
  state.broken = true
  await page.goto(base + '#/wallpapers?q=holly')
  await expect(note(page)).toBeVisible()
  state.broken = false
  await button(page, 'Retry Holly Archer').click()
  await expect(button(page, 'Myth Holly Archer')).toBeEnabled()
  await retry(page)
  await expect(button(page, 'Myth Holly Archer')).toBeEnabled()
})
