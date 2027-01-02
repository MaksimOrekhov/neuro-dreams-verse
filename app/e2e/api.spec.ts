import { test, expect, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { buildCatalog } from '../src/catalog'
import { live } from '../src/content/live'
import { expandGallery, button, ready, requestGate, verifyOriginal } from './helpers'
const base = 'http://127.0.0.1:4188/'
const polarId = Math.max(...live.works.map((work) => work.id)) + 1
const files = new Map<string, string>()
function fixture(extra = false) {
  const catalog = structuredClone(live)
  if (extra) {
    // Polar simulates a new API release. Inheriting Winter Watch's date
    // would move the snapshot sentinel off the first page as the catalog grows.
    const publishedAt = catalog.works
      .map((w) => w.publishedAt)
      .sort()
      .at(-1)!
    const work = {
      ...structuredClone(catalog.works.find((w) => w.id === 10001)!),
      publishedAt,
      id: polarId,
      slug: 'polar-light',
      title: 'Polar Light',
    }
    catalog.works.push(work)
    catalog.releases.push({
      ...catalog.releases.find((r) => r.slug === 'winter-watch')!,
      publishedAt,
      id: 'Polar_X',
      number: Math.max(...catalog.releases.map((release) => release.number)) + 1,
      slug: 'polar',
      title: 'Polar',
      cover: polarId,
      members: [polarId],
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

test('a 1,000-work gallery pages, restores the open card and selects across pages', async ({
  page,
}) => {
  test.setTimeout(60000)
  const {
    data: { catalog },
  } = await mock(page)
  const release = catalog.releases.find((item) => item.slug === 'winter-watch')!
  const original = catalog.works.find((item) => item.id === release.cover)!
  for (let id = polarId; catalog.works.length < 1000; id++) {
    const work = { ...structuredClone(original), id, slug: 'winter-' + id, title: 'Winter ' + id }
    for (const asset of Object.values(work.variants)) {
      const path = files.get(asset.url)!
      asset.url = asset.url.replace('/' + original.id + '-', '/' + id + '-')
      files.set(asset.url, path)
    }
    catalog.works.push(work)
    release.members.push(id)
  }
  await page.goto(base + '#/gallery')
  const cards = page.locator('.grid .target')
  await expect(page.locator('.summary')).toContainText('1000 artworks')
  await expect(cards).toHaveCount(48)
  await button(page, 'Show more').click()
  await expect(cards).toHaveCount(96)
  const next = cards.nth(48)
  await expect(next).toBeFocused()
  const title = await next.innerText()
  await next.click()
  await expect(page.locator('.work h1')).toHaveText(title)
  await button(page, 'Back').click()
  await expect(cards).toHaveCount(96)
  await expect(next).toBeFocused()
  await button(page, 'Select artworks').click()
  await button(page, 'Select all').click()
  await expect(page.locator('.selection [role=status]')).toHaveText('1000 selected')
  await expect(page.locator('.grid .chosen')).toHaveCount(96)
  await button(page, 'Save').click()
  await expect
    .poll(() => page.evaluate(() => JSON.parse(localStorage['ndv.saved']).length))
    .toBe(1000)
  await page.getByRole('searchbox').fill('Moonveil')
  await expect(cards).toHaveCount(1)
  await expect(cards.first()).toHaveText('Moonveil')
})
async function retry(page: Page) {
  await note(page).getByRole('button').click()
  await expect(note(page)).toHaveCount(0)
}
const preview = (page: Page, title: string) =>
  page.getByRole('link', { name: 'Preview ' + title, exact: true })
const recoveredImage = (page: Page, id: number) =>
  page.locator('.grid article[data-work="' + id + '"] .picture:not(.failed):not(.loading) img')
async function ratio(page: Page, value: number) {
  await page.locator('[data-act=device]').click()
  await page.locator('[data-act=device-ratios]').click()
  await page.getByRole('option', { name: '9:' + value, exact: true }).click()
  await expect(page.locator('.editor')).toHaveAttribute('data-device', 'ratio-' + value)
  await expect(page.locator('.moon-popup')).toHaveCount(0)
}
async function fileSelected(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Save to folders' })
  await dialog.getByRole('button', { name: /^Save (?:\d+ )?artworks?$/ }).click()
  await expect(dialog).toHaveCount(0)
}
async function folder(page: Page, name: string) {
  for (const label of ['Select', 'Select all', 'Add to folder']) await button(page, label).click()
  await page.getByRole('textbox', { name: 'Folder name' }).fill(name)
  await fileSelected(page)
  await page.locator('.parts [href="#/saved?view=folders"]').click()
  await page.locator('.folders a').filter({ hasText: name }).click()
  await expect(page).toHaveURL(/view=/)
}
test('mixed downloads survive withdrawal, filtering, clear, Undo and republication @critical', async ({
  page,
}) => {
  const state = await mock(page, true)
  await page.goto(base + 'brand/favicon.svg')
  const history = [polarId, 0, polarId].map((id, i) => ({
    id,
    format: 'JPG',
    width: 320,
    height: 568,
    time: 1000 - i,
  }))
  await page.evaluate(
    (entries) => localStorage.setItem('ndv.requests', JSON.stringify(entries)),
    history,
  )
  const url = base + '#/favorites?view=downloads'
  await page.goto(url)
  const rows = page.locator('.request-log article')
  await expect(rows).toHaveCount(3)
  state.data = { ...fixture(), revision: '3' }
  await refresh(page)
  await expect(rows).toHaveCount(1)
  await expect(page.locator('.missing')).toContainText('2 unavailable requests')
  expect(await page.evaluate(() => JSON.parse(localStorage['ndv.requests']))).toHaveLength(3)
  await page.goto(url + '&q=polar')
  await expect(page.locator('.empty')).toContainText('No matches')
  await page.locator('.empty button').filter({ hasText: 'Clear search' }).click()
  await button(page, 'Clear history').click()
  await expect(rows).toHaveCount(0)
  await expect(page.locator('.missing')).toContainText('2 unavailable requests')
  await button(page, 'Undo').click()
  await button(page, 'Clear unavailable').click()
  await expect(rows).toHaveCount(1)
  await expect(page.locator('.missing')).toHaveCount(0)
  await button(page, 'Undo').click()
  await expect(page.locator('.missing')).toBeVisible()
  state.data = { ...fixture(true), revision: '4' }
  await refresh(page)
  await expect(rows).toHaveCount(3)
  await expect(rows.first()).toContainText('Polar Light')
  await expect(page.locator('.missing')).toHaveCount(0)
  expect(await page.evaluate(() => JSON.parse(localStorage['ndv.requests']))).toEqual(history)
})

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
  await expect(page.locator('[data-act=jpg]')).toBeEnabled()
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
  await preview(page, 'Polar Light').click()
  await expect(page.locator('.editor h1')).toHaveText('Polar Light')
  await page.reload()
  await expect(page.locator('.editor h1')).toHaveText('Polar Light')
  expect(state.requests.at(-1)).toBe('"v2"')
  await page.goBack()
  await expect(page.locator('.editor')).toHaveCount(0)
  await page.goForward()
  await expect(page.locator('.editor h1')).toHaveText('Polar Light')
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
  await expect(page.locator('.editor h1')).toHaveText('Polar Light')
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
  await button(page, 'Save collection, Polar').click()
  await preview(page, 'Polar Light').click()
  await page.locator('.editor .heart').click()
  await Promise.all([page.waitForEvent('download'), page.locator('[data-act=jpg]').click()])
  await button(page, 'Back from preview').click()
  await expect(page.locator('.editor')).toHaveCount(0)
  await page.goto(base + '#/favorites')
  await folder(page, 'Polar')
  await expandGallery(other)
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
  await expect(page).toHaveURL(/preview\/polar-light/)
  await Promise.all([other.reload(), page.reload()])
  await expect(note(page)).toContainText('temporarily unavailable')
  await expect(note(other)).toBeVisible()
  await expect(page).toHaveURL(/preview\/polar-light/)
  const read = () =>
    other.evaluate(() =>
      ['saved', 'folders', 'collections', 'recent', 'requests'].map((k) =>
        JSON.parse(localStorage['ndv.' + k]),
      ),
    )
  const before = await read()
  expect(before[0]).toEqual([polarId, 0])
  expect(before[1].map((f: { ids: number[] }) => f.ids)).toEqual([[polarId], [0]])
  expect(before[2]).toEqual(['Polar_X'])
  expect(before[3]).toContain(polarId)
  expect(before[4][0].id).toBe(polarId)
  a.offline = a.broken = b.offline = b.broken = false
  await retry(page)
  await retry(other)
  await expect(page.locator('.editor h1')).toHaveText('Polar Light')
  expect(await read()).toEqual(before)
  await other.goto(base + '#/favorites?view=downloads')
  await expect(other.locator('.request-log')).toContainText('Polar Light')
})
test('API preview ratios, screens, failed export and original retry @critical', async ({
  page,
}) => {
  const state = await mock(page)
  await page.goto(base + '#/wallpapers?art=holly-archer')
  const editor = page.locator('.editor')
  const action = editor.locator('[data-act=jpg]')
  await expect(action).toBeEnabled()
  expect(state.downloads).toBe(0)
  for (const name of ['Clean', 'Home', 'Lock'])
    await editor.getByRole('button', { name, exact: true }).click()
  for (const [value, width] of [
    [20, 979],
    [16, 1224],
    [18, 1088],
    [19.5, 1004],
  ]) {
    await ratio(page, value)
    await expect(action).toContainText(width + ' × 2176')
  }
  state.broken = true
  await action.click()
  await expect(page.locator('.notice')).toContainText('Could not create')
  expect(await page.evaluate(() => localStorage.getItem('ndv.requests'))).toBeNull()
  state.broken = false
  await verifyOriginal(
    page,
    'Holly Archer',
    'public/media/holly-archer-v1-download.webp',
    editor.locator('[data-act=webp]'),
  )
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
        if (path.includes('art=')) await expect(tab.locator('[data-act=jpg]')).toBeEnabled()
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
  await button(page, 'Save collection, Polar').click()
  await button(page, 'Save Polar Light').click()
  await page.goto(base + '#/favorites')
  await folder(page, 'Polar')
  state.offline = state.broken = true
  await page.reload()
  await expect(note(page)).toBeVisible()
  await expect(page.locator('.empty')).toContainText('temporarily unavailable')
  await page.goto(base + '#/wallpapers')
  await expandGallery(page)
  await button(page, 'Save Moonveil').click()
  await page.goto(base + '#/favorites')
  for (const name of ['Select', 'Select all', 'Add to folder']) await button(page, name).click()
  await page.getByRole('checkbox', { name: /Polar/ }).check()
  await fileSelected(page)
  await page.reload()
  await expect(note(page)).toBeVisible()
  await expect(page.locator('.grid article')).toHaveCount(1)
  const ids = () => page.evaluate(() => JSON.parse(localStorage['ndv.folders'])[0].ids)
  expect(await ids()).toEqual([polarId, 0])
  await button(page, 'Remove from Saved: Moonveil').click()
  await expect(button(page, 'Undo')).toBeVisible()
  state.offline = state.broken = false
  await retry(page)
  await button(page, 'Undo').click()
  await expect(page.locator('.grid article')).toHaveCount(2)
  expect(await ids()).toEqual([polarId, 0])
  await page.locator('.parts [href="#/saved?view=series"]').click()
  await expect(page.locator('.exhibit')).toContainText('Polar')
})
test('unavailable image can retry the exact server URL', async ({ page }) => {
  const state = await mock(page)
  state.broken = true
  await page.goto(base + '#/wallpapers?q=holly')
  await expect(note(page)).toBeVisible()
  state.broken = false
  await button(page, 'Retry Holly Archer').click()
  await expect(recoveredImage(page, 10001)).toBeVisible()
  await expect(preview(page, 'Holly Archer')).toBeEnabled()
  await retry(page)
  await expect(recoveredImage(page, 10001)).toBeVisible()
  await expect(preview(page, 'Holly Archer')).toBeEnabled()
})
async function stored(page: Page, patch?: Record<string, unknown>) {
  return page.evaluate(
    (changes) =>
      new Promise<string | undefined>((resolve, reject) => {
        const open = indexedDB.open('ndv.public')
        // Only the app can create the schema. Never let a probe create an empty v1 database.
        open.onupgradeneeded = () => open.transaction!.abort()
        open.onerror = () => reject(open.error)
        open.onblocked = () => reject(Error('Blocked while opening ndv.public'))
        open.onsuccess = () => {
          const db = open.result
          try {
            const tx = db.transaction('snapshots', changes ? 'readwrite' : 'readonly')
            const store = tx.objectStore('snapshots')
            const read = store.getAll()
            read.onsuccess = () => {
              const record = read.result[0]
              if (changes && record) store.put({ ...record, ...changes }, record.source)
            }
            tx.oncomplete = () => resolve(read.result[0]?.revision)
            tx.onabort = () => reject(tx.error ?? Error('Snapshot transaction aborted'))
          } catch (error) {
            reject(error)
          } finally {
            db.close()
          }
        }
      }),
    patch,
  )
}
async function seed(page: Page, extra = true) {
  const state = await mock(page, extra)
  // The gallery may already be visible while the app is still opening IndexedDB.
  // Observe its real commit before opening a second connection for verification.
  await page.addInitScript(() => {
    const transaction = IDBDatabase.prototype.transaction
    IDBDatabase.prototype.transaction = function (...args: Parameters<typeof transaction>) {
      const tx = transaction.apply(this, args)
      if (
        this.name === 'ndv.public' &&
        tx.mode === 'readwrite' &&
        tx.objectStoreNames.contains('snapshots')
      ) {
        IDBDatabase.prototype.transaction = transaction
        tx.addEventListener('complete', () => performance.mark('snapshot-committed'))
      }
      return tx
    }
  })
  await page.goto(base + '#/wallpapers')
  await expect(page.locator('.grid [data-save]').first()).toBeVisible()
  await expect
    .poll(() => page.evaluate(() => performance.getEntriesByName('snapshot-committed').length), {
      message: 'The application must commit its first snapshot to IndexedDB',
    })
    .toBe(1)
  expect(await stored(page)).toBe(state.data.revision)
  return state
}
test('NDV31 slow initial IndexedDB open still seeds an empty cache @critical', async ({ page }) => {
  await page.addInitScript(() => {
    const open = IDBFactory.prototype.open
    let remaining = 2
    IDBFactory.prototype.open = function (...args: Parameters<typeof open>) {
      const result = open.apply(this, args)
      if (args[0] === 'ndv.public') {
        if (--remaining === 0) IDBFactory.prototype.open = open
        result.addEventListener(
          'success',
          (event) => {
            event.stopImmediatePropagation()
            setTimeout(() => result.onsuccess?.call(result, event), 1000)
          },
          { once: true },
        )
      }
      return result
    }
  })
  await seed(page)
})
test('NDV31 repairs inflated corrupt snapshot @critical', async ({ page }) => {
  const state = await seed(page)
  await stored(page, { revision: '999', body: '{' })
  expect(await stored(page)).toBe('999')
  await page.reload()
  await expect(preview(page, 'Polar Light')).toBeVisible()
  await expect.poll(() => stored(page)).toBe('2')
  state.offline = true
  await page.reload()
  await expect(preview(page, 'Polar Light')).toBeVisible()
  expect(state.requests.at(-1)).toBe('"v2"')
})
test('NDV31 partial outage @critical', async ({ page }) => {
  const state = await seed(page, false)
  state.offline = true
  await page.route('**/media/v1/**', (r) =>
    r.request().url().includes('/0-thumb-') ? r.fallback() : r.fulfill({ status: 503 }),
  )
  await page.reload()
  await expect(page.locator('.grid img[src^="./"]').first()).toBeVisible()
  await page.unroute('**/media/v1/**')
  await mock(page)
  await retry(page)
  await expect(page.locator('.grid img[src^="/media"]').first()).toBeVisible()
})
test('NDV31 rollback @critical', async ({ page }) => {
  const state = await seed(page)
  await button(page, 'Save Polar Light').click()
  state.data = fixture()
  await page.reload()
  await expect.poll(() => stored(page)).toBe('1')
  await expect(note(page)).toHaveCount(0)
  expect(state.requests.slice(-2)).toEqual(['"v2"', undefined])
  state.offline = true
  await page.reload()
  await expect(note(page)).toBeVisible()
  expect(state.requests.at(-1)).toBe('"v1"')
  state.offline = false
  state.data = fixture(true)
  await retry(page)
  await page.goto(base + '#/favorites')
  await expect(preview(page, 'Polar Light')).toBeVisible()
})
test('NDV31 restore missing collection @critical', async ({ page }) => {
  const state = await seed(page, false)
  state.offline = true
  await page.goto(base + '#/collections/not-here')
  await page.reload()
  await expect(note(page)).toBeVisible()
  state.offline = false
  await retry(page)
  await expect(page).toHaveURL(/#\/collections$/)
  await expect(page.locator('main')).not.toBeEmpty()
})

for (const kind of [
  'checksum',
  'manifest',
  'revision',
  'etag',
  'format',
  'schema',
  'source',
  'structured',
]) {
  test('NDV31 replaces invalid ' + kind, async ({ page }) => {
    const state = await seed(page)
    const data = fixture(true)
    data.revision = '999'
    if (kind === 'manifest') data.catalog.releases.at(-1)!.members = [123456]
    if (kind === 'schema') data.schemaVersion = 2
    if (kind === 'revision') data.revision = '3'
    const etag = kind === 'etag' ? 'invalid' : '"inflated"'
    const body = JSON.stringify(data)
    const checksum = createHash('sha256')
      .update(etag + '\n' + body)
      .digest('hex')
    await stored(page, {
      revision: '999',
      etag,
      body,
      checksum: kind === 'checksum' ? 'bad' : checksum,
      version: kind === 'format' ? 2 : 1,
      ...(kind === 'structured' ? { body: { invalid: true } } : {}),
      ...(kind === 'source' ? { source: 'elsewhere' } : {}),
    })
    await page.reload()
    await expect(preview(page, 'Polar Light')).toBeVisible()
    expect(state.requests.at(-1)).toBeUndefined()
    expect(await stored(page)).toBe('2')
    await page.reload()
    await expect(preview(page, 'Polar Light')).toBeVisible()
    expect(state.requests.at(-1)).toBe('"v2"')
  })
}
for (const path of ['home', 'collections', 'favorites', 'wallpapers']) {
  test('NDV31 GET outage despite healthy HEAD on ' + path, async ({ page }) => {
    const state = await seed(page, false)
    await expandGallery(page)
    await button(page, 'Save Moonveil').click()
    await page.goto(base + '#/' + path)
    state.offline = true
    let probes = 0
    await page.route('**/media/v1/**', (r) => {
      if (r.request().method() === 'HEAD') return r.fallback()
      if (r.request().resourceType() === 'fetch') probes++
      return r.fulfill({ status: 503 })
    })
    await page.reload()
    await expect(page.locator('main img[src^="./"]').first()).toBeVisible()
    expect(probes).toBeLessThanOrEqual(3)
    expect(await stored(page)).toBe('1')
  })
}
test('NDV31 single failed first thumbnail keeps cached gallery', async ({ page }) => {
  const state = await seed(page)
  state.offline = true
  await page.route('**/media/v1/0-thumb-*', (r) => r.fulfill({ status: 503 }))
  await page.reload()
  await expandGallery(page)
  await button(page, 'Save Moonveil').scrollIntoViewIfNeeded()
  await expect(button(page, 'Retry Moonveil')).toBeVisible()
  await expect(preview(page, 'Polar Light')).toBeEnabled()
})
for (const event of ['focus', 'online']) {
  test(
    'NDV31 ' + event + ' removes unknown art without losing filters or adding history',
    async ({ page }) => {
      const state = await seed(page)
      state.offline = true
      await page.goto(base + '#/wallpapers?q=polar&art=missing')
      await expect(page).toHaveURL(/preview\/missing/)
      await page.reload()
      await expect(note(page)).toBeVisible()
      const length = await page.evaluate(() => history.length)
      state.offline = false
      await page.evaluate((name) => window.dispatchEvent(new Event(name)), event)
      await expect(page).toHaveURL(/wallpapers\?q=polar$/)
      await expect(preview(page, 'Polar Light')).toBeVisible()
      expect(await page.evaluate(() => history.length)).toBe(length)
    },
  )
}
test('NDV31 navigation during delayed Retry wins', async ({ page }) => {
  const state = await seed(page)
  state.offline = true
  await page.goto(base + '#/collections/not-here')
  await page.reload()
  await expect(note(page)).toBeVisible()
  state.offline = false
  const gate = requestGate()
  await page.route('**/api/v1/catalog', async (r) => {
    await gate.promise
    await r.fallback()
  })
  await note(page).getByRole('button').click()
  await page.goto(base + '#/wallpapers?q=polar')
  await expect(preview(page, 'Polar Light')).toBeVisible()
  gate.resolve()
  await expect(note(page)).toHaveCount(0)
  await expect(page).toHaveURL(/wallpapers\?q=polar$/)
})
test('NDV31 quota failure leaves online gallery usable', async ({ page }) => {
  await page.addInitScript(() => {
    IDBObjectStore.prototype.put = () => {
      throw new DOMException('Full', 'QuotaExceededError')
    }
  })
  await mock(page, true)
  await page.goto(base + '#/wallpapers')
  await expect(preview(page, 'Polar Light')).toBeEnabled()
  await expect(note(page)).toHaveCount(0)
})
for (const rollback of [true, false]) {
  test(
    'NDV31 concurrent tab cannot undo ' + (rollback ? 'rollback' : 'repair'),
    async ({ page, context }) => {
      const state = await seed(page, rollback)
      if (!rollback) await stored(page, { revision: '999', body: '{' })
      const other = await context.newPage()
      const next = await mock(other, !rollback)
      const gate = requestGate()
      await page.route('**/api/v1/catalog', async (r) => {
        await gate.promise
        await r.fulfill({ json: state.data, headers: { etag: '"old"' } })
      })
      const pending = page.waitForRequest('**/api/v1/catalog')
      await page.reload()
      await pending
      await other.goto(base + '#/wallpapers')
      await expect.poll(() => stored(other)).toBe(next.data.revision)
      gate.resolve()
      await expect(note(page)).toBeVisible()
      expect(await stored(page)).toBe(next.data.revision)
      await expect(preview(page, 'Polar Light')).toHaveCount(rollback ? 0 : 1)
    },
  )
}
test('NDV31 late lazy failures replace an initially usable sample', async ({ page }) => {
  const state = await seed(page, false)
  state.offline = true
  await page.route('**/media/v1/**', (r) =>
    r.request().resourceType() === 'image' ? r.fulfill({ status: 503 }) : r.fallback(),
  )
  await page.reload()
  await expect(page.locator('.grid img[src^="./"]').first()).toBeVisible()
  expect(await stored(page)).toBe('1')
  await expect(page.locator('.failed')).toHaveCount(0)
  expect(state.requests.length).toBe(2)
})

test('NDV31 corrupted cache, offline folder and history Undo survive two tabs and republication', async ({
  page,
  context,
}) => {
  test.setTimeout(60000)
  const a = await mock(page, true)
  await page.goto(base + '#/collections/polar')
  await button(page, 'Save collection, Polar').click()
  await preview(page, 'Polar Light').click()
  await page.locator('.editor .heart').click()
  await Promise.all([page.waitForEvent('download'), page.locator('[data-act=jpg]').click()])
  await button(page, 'Back from preview').click()
  await expect(page.locator('.editor')).toHaveCount(0)
  await page.goto(base + '#/favorites')
  await folder(page, 'Polar')
  const other = await context.newPage()
  const b = await seed(other)
  a.offline = b.offline = a.broken = b.broken = true
  await stored(other, { revision: '999', body: '{' })
  await Promise.all([page.reload(), other.reload()])
  await expect(note(page)).toBeVisible()
  await expect(note(other)).toBeVisible()
  await expandGallery(other)
  await button(other, 'Save Moonveil').click()
  await preview(other, 'Moonveil').click()
  await button(other, 'Back from preview').click()
  await expect(other.locator('.editor')).toHaveCount(0)
  await other.goto(base + '#/favorites')
  for (const name of ['Select', 'Select all', 'Add to folder']) await button(other, name).click()
  await other.getByRole('checkbox', { name: /Polar/ }).check()
  await fileSelected(other)
  await page.goto(base + '#/favorites?view=recent')
  const recent = () => page.evaluate(() => JSON.parse(localStorage['ndv.recent']))
  await expect.poll(recent).toEqual([0, polarId])
  await button(page, 'Clear history').click()
  expect(await recent()).toEqual([polarId])
  await button(page, 'Undo').click()
  expect(await recent()).toEqual([0, polarId])
  await Promise.all([page.reload(), other.reload()])
  await expect(note(page)).toBeVisible()
  await expect(note(other)).toBeVisible()
  a.offline = b.offline = a.broken = b.broken = false
  a.data = b.data = fixture()
  await Promise.all([retry(page), retry(other)])
  expect(await stored(other)).toBe('1')
  a.data = b.data = fixture(true)
  await refresh(other)
  await expect(preview(other, 'Polar Light')).toBeVisible()
  await refresh(page)
  await expect(preview(page, 'Polar Light')).toBeVisible()
  for (const tab of [page, other]) {
    const data = await tab.evaluate(() =>
      ['saved', 'folders', 'collections', 'recent', 'requests'].map((k) =>
        JSON.parse(localStorage['ndv.' + k]),
      ),
    )
    expect(data[0]).toEqual([polarId, 0])
    expect(data[1][0].ids).toEqual([polarId, 0])
    expect(data[2]).toEqual(['Polar_X'])
    expect(data[3]).toEqual([0, polarId])
    expect(data[4][0].id).toBe(polarId)
  }
})

test('NDV31 recovered preview keeps ratio through focus, 304 and identical media', async ({
  page,
}) => {
  const state = await seed(page, false)
  await expandGallery(page)
  await preview(page, 'Holly Archer').click()
  const action = page.locator('[data-act=jpg]')
  await ratio(page, 16)
  await expect(action).toContainText('1224 × 2176')
  state.offline = true
  await refresh(page)
  await expect(note(page)).toBeAttached()
  await expect(note(page).locator('button')).toHaveAttribute('aria-disabled', 'false')
  state.offline = false
  await refresh(page)
  await expect(note(page)).toHaveCount(0)
  await expect(action).toContainText('1224 × 2176')
  state.data = fixture(true)
  await refresh(page)
  await expect.poll(() => stored(page)).toBe('2')
  await expect(action).toContainText('1224 × 2176')
})
test('NDV31 unknown collection on changed 200 replaces only current history entry', async ({
  page,
}) => {
  const state = await seed(page, false)
  state.offline = true
  await refresh(page)
  await expect(note(page)).toBeVisible()
  await page.goto(base + '#/collections/not-here?q=winter')
  await expect(note(page)).toContainText('This link')
  state.offline = false
  state.data = fixture(true)
  await retry(page)
  await expect(page).toHaveURL(/collections\?q=winter$/)
  await page.goBack()
  await expect(page).toHaveURL(/wallpapers$/)
  await page.goForward()
  await page.reload()
  await expect(page).toHaveURL(/collections\?q=winter$/)
  await expect(page.locator('main')).toContainText('Winter Watch')
})

async function failedRetry(page: Page) {
  const request = page.waitForResponse('**/api/v1/catalog')
  await note(page).getByRole('button').click()
  expect((await request).status()).toBe(503)
  await expect(note(page).locator('button')).toHaveAttribute('aria-disabled', 'false')
}
test('NDV31 repeated global Retry repairs Moonveil after a failed retry @critical', async ({
  page,
  browserName,
}) => {
  const state = await seed(page, false)
  state.offline = true
  await page.route('**/media/v1/0-thumb-*', (r) =>
    state.offline ? r.fulfill({ status: 503 }) : r.fallback(),
  )
  await page.reload()
  await expandGallery(page)
  await button(page, 'Save Moonveil').scrollIntoViewIfNeeded()
  await expect(page.locator('.picture.failed')).toHaveCount(1)
  await failedRetry(page)
  state.offline = false
  const request = page.waitForResponse('**/api/v1/catalog')
  await retry(page)
  expect((await request).status()).toBe(browserName === 'webkit' ? 200 : 304)
  await expect(page.locator('.catalog-announcement')).toHaveText('Gallery restored.')
  await expect(page.locator('.picture.failed')).toHaveCount(0)
  await expect(page.locator('img[src*="/0-thumb-"]')).toHaveJSProperty('complete', true)
})

async function outage(page: Page, ids: number[], path = 'wallpapers') {
  const state = await seed(page, false)
  if (path === 'favorites') {
    await expandGallery(page)
    for (const name of ['Moonveil', 'Crimson Rose']) await button(page, 'Save ' + name).click()
  }
  await page.goto(base + '#/' + path)
  const broken = new Set(ids)
  const images: string[] = []
  state.offline = true
  await page.route('**/media/v1/*-thumb-*', (route) => {
    const url = new URL(route.request().url())
    const id = Number(url.pathname.split('/').at(-1)!.split('-')[0])
    if (route.request().resourceType() === 'image') images.push(url.pathname + url.search)
    return broken.has(id) ? route.fulfill({ status: 503 }) : route.fallback()
  })
  await page.reload()
  await expect(note(page)).toBeVisible()
  // New publications can put a failed thumbnail beyond the lazy-loading range.
  if (path === 'wallpapers') {
    await expandGallery(page)
    for (const id of ids)
      await page.locator('article[data-work="' + id + '"]').scrollIntoViewIfNeeded()
  }
  // Home defers the release grid until a user scrolls past the deck.
  if (path === 'home') await page.locator('.further .grid').first().scrollIntoViewIfNeeded()
  // Older releases may be beyond the native lazy-loading threshold.
  if (path === 'collections')
    for (const id of ids)
      await page
        .locator('.exhibit img[src*="/' + id + '-thumb-"]')
        .first()
        .scrollIntoViewIfNeeded()
  // A work can appear both in New releases and on the collection cover.
  // Count failed URLs, then verify every associated element after recovery.
  const failed = page.locator('img[data-failed-src]')
  await expect
    .poll(() =>
      failed.evaluateAll((elements) =>
        [...new Set(elements.map((el) => el.getAttribute('data-failed-src')))].sort(),
      ),
    )
    .toEqual(
      ids.map((id) => state.data.catalog.works.find((w) => w.id === id)!.variants.thumb.url).sort(),
    )
  await failedRetry(page)
  images.length = 0
  return { state, broken, images }
}
test('NDV31 repeated global Retry handles two failures and partial media recovery', async ({
  page,
}) => {
  const { state, broken, images } = await outage(page, [0, 1])
  await failedRetry(page)
  await failedRetry(page)
  expect(images).toEqual([])
  state.offline = false
  broken.delete(0)
  await note(page).getByRole('button').click()
  await expect(recoveredImage(page, 0)).toBeVisible()
  await expect(preview(page, 'Moonveil')).toBeEnabled()
  await expect(button(page, 'Retry Crimson Rose')).toBeVisible()
  await expect(note(page)).toBeVisible()
  await expect(page.locator('.catalog-announcement')).toBeEmpty()
  expect(images.sort()).toEqual([0, 1].map((id) => state.data.catalog.works[id].variants.thumb.url))
  images.length = 0
  broken.clear()
  await retry(page)
  await expect(recoveredImage(page, 1)).toBeVisible()
  await expect(preview(page, 'Crimson Rose')).toBeEnabled()
  expect(images).toEqual([state.data.catalog.works[1].variants.thumb.url])
})

// Home shows the highest release number when publication dates tie.
const newest = buildCatalog(live).releases.sort(
  (a, b) => b.publishedAt.localeCompare(a.publishedAt) || b.number - a.number,
)[0]!
for (const [path, id, event] of [
  ['home', newest.members[1] ?? newest.cover, 'focus'],
  ['collections', 0, 'online'],
  ['favorites', 0, 'focus'],
] as const) {
  test('NDV31 repeated global Retry via ' + event + ' on ' + path, async ({ page }) => {
    const { state, broken, images } = await outage(page, [id], path)
    if (path === 'favorites') {
      await button(page, 'Select').click()
      await button(page, 'Select Crimson Rose').click()
    }
    broken.clear()
    state.offline = false
    await page.evaluate((name) => window.dispatchEvent(new Event(name)), event)
    await expect(note(page)).toHaveCount(0)
    await expect(page.locator('.catalog-announcement')).toHaveText('Gallery restored.')
    const pictures = page.locator('img[src*="/' + id + '-thumb-"]')
    await expect(page.locator('img[data-failed-src]')).toHaveCount(0)
    await expect(pictures.first()).toBeVisible()
    expect(
      await pictures.evaluateAll((images) =>
        images.every((el) => (el as HTMLImageElement).naturalWidth > 0),
      ),
    ).toBe(true)
    expect(images.filter((url) => url.includes('/' + id + '-thumb-'))).toHaveLength(1)
    if (path === 'favorites')
      await expect(button(page, 'Select Crimson Rose')).toHaveAttribute('aria-pressed', 'true')
  })
}
test('NDV31 repeated global Retry preserves filtered URL and scroll on same-body 200', async ({
  page,
}) => {
  const { state, broken, images } = await outage(page, [0], 'wallpapers?q=e&sort=oldest')
  const url = page.url()
  await page.evaluate(() => window.scrollTo(0, 320))
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(320)
  // Finish loading cards newly exposed by the scroll before measuring Retry.
  await page.waitForLoadState('networkidle')
  images.length = 0
  broken.clear()
  await page.route('**/api/v1/catalog', (r) =>
    r.fulfill({ json: state.data, headers: { etag: '"v1"' } }),
  )
  await retry(page)
  await expect(recoveredImage(page, 0)).toBeVisible()
  await expect(preview(page, 'Moonveil')).toBeEnabled()
  await expect(page).toHaveURL(url)
  expect(await page.evaluate(() => scrollY)).toBe(320)
  expect(images).toEqual([state.data.catalog.works[0].variants.thumb.url])
})
test('NDV31 repeated global Retry skips locally repaired images', async ({ page }) => {
  const { state, broken, images } = await outage(page, [0])
  broken.clear()
  await button(page, 'Retry Moonveil').click()
  await expect(recoveredImage(page, 0)).toBeVisible()
  await expect(preview(page, 'Moonveil')).toBeEnabled()
  state.offline = false
  await retry(page)
  expect(images).toEqual([state.data.catalog.works[0].variants.thumb.url])
})
test('NDV31 repeated global Retry ignores cards removed during request', async ({ page }) => {
  const { state, broken, images } = await outage(page, [0])
  const gate = requestGate()
  await page.route('**/api/v1/catalog', async (r) => {
    await gate.promise
    await r.fallback()
  })
  state.offline = false
  broken.clear()
  await note(page).getByRole('button').click()
  await page.goto(base + '#/favorites')
  await expect(page.locator('.empty')).toBeVisible()
  gate.resolve()
  await expect(note(page)).toHaveCount(0)
  await expect(page).toHaveURL(/favorites$/)
  expect(images).toEqual([])
})
test('NDV31 repeated global Retry uses only the new versioned URL on revision change', async ({
  page,
}) => {
  const { state, images } = await outage(page, [0])
  state.offline = false
  state.data = fixture(true)
  const thumb = state.data.catalog.works[0].variants.thumb
  const old = thumb.url
  thumb.version++
  thumb.url = old.replace('-thumb-1-', '-thumb-2-')
  files.set(thumb.url, files.get(old)!)
  await page.route('**/media/v1/0-thumb-2-*', (r) =>
    r.fulfill({ path: files.get(old)!, contentType: 'image/webp' }),
  )
  await retry(page)
  await expandGallery(page)
  await expect(recoveredImage(page, 0)).toBeVisible()
  await expect(preview(page, 'Moonveil')).toBeEnabled()
  await expect(page.locator('img[src*="/0-thumb-"]')).toHaveAttribute('src', thumb.url)
  expect(images).not.toContain(old)
})

test('NDV31 repeated global Retry retains preview crop and zoom while recovering a different card', async ({
  page,
}) => {
  const { state, broken } = await outage(page, [0])
  await preview(page, 'Holly Archer').click()
  const phone = page.locator('[data-crop]')
  await ratio(page, 16)
  await expect(page.locator('[data-act=jpg]')).toBeEnabled()
  await expect(page.locator('[data-act=jpg]')).toContainText('1224 × 2176')
  await phone.press('=')
  await phone.press('ArrowDown')
  await expect(page.getByLabel('Zoom', { exact: true })).toHaveValue('110')
  await expect(page.locator('[data-act=jpg]')).toContainText('1113 × 1978')
  const crop = () =>
    phone.locator('img.current').evaluate(async (el) => {
      await new Promise(requestAnimationFrame)
      const image = el as HTMLImageElement
      const { x, y, width, height } = image.getBoundingClientRect()
      const frame = image.closest('[data-crop]')!.getBoundingClientRect()
      return { x: x - frame.x, y: y - frame.y, width, height, source: image.currentSrc }
    })
  const before = await crop()
  const url = page.url()
  state.offline = false
  broken.clear()
  await refresh(page)
  await expect(note(page)).toHaveCount(0)
  await expect(page).toHaveURL(url)
  await expect(page.locator('[data-act=jpg]')).toContainText('1113 × 1978')
  await expect(page.getByLabel('Zoom', { exact: true })).toHaveValue('110')
  expect(await crop()).toEqual(before)
  await button(page, 'Back from preview').click()
  await expect(recoveredImage(page, 0)).toBeVisible()
  await expect(preview(page, 'Moonveil')).toBeEnabled()
})

test('NDV31 repeated global Retry releases pending images on navigation', async ({ page }) => {
  const { state, broken } = await outage(page, [0])
  state.offline = false
  broken.clear()
  const gate = requestGate()
  await page.route('**/media/v1/0-thumb-*', async (route) => {
    await gate.promise
    await route.fulfill({ status: 503 })
  })
  const pending = page.waitForRequest('**/media/v1/0-thumb-*')
  await note(page).getByRole('button').click()
  await pending
  await expect(page.locator('.catalog-announcement')).toBeEmpty()
  await page.goto(base + '#/favorites')
  await expect(page.locator('.empty')).toBeVisible()
  gate.resolve()
  await expect(note(page)).toHaveCount(0)
  await expect(page).toHaveURL(/favorites$/)
})
