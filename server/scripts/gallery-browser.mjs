import { live } from '../../app/src/content/live.ts'
import { readFile } from 'node:fs/promises'
import { fixture } from '../test/media-fixture.mjs'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { milestone } from '../../scripts/gallery-milestone.mjs'
import assert from 'node:assert/strict'
const fromApp = createRequire(new URL('../../app/package.json', import.meta.url))
const { chromium } = fromApp('@playwright/test')
const { createServer } = await import(pathToFileURL(fromApp.resolve('vite')))
await fixture(async ({ sync, start, stop, media, query, load }) => {
  const publish = async () => {
    assert.ok((await sync({ apply: true })).ready)
    assert.ok((await sync({ verify: true })).ready)
  }
  await publish()
  process.env.VITE_CATALOG_MODE = 'api'
  process.env.NDV_DEV_API = await start()
  const port = Number(new URL(process.env.NDV_DEV_API).port)
  const vite = await createServer({
    root: resolve('../app'),
    server: { host: '127.0.0.1', port: 0, open: false },
  })
  const browser = await chromium.launch()
  try {
    await vite.listen()
    const page = await browser.newPage()
    page.on('pageerror', (error) => console.error(error))
    page.on('response', (r) => {
      if (r.url().endsWith('/api/v1/catalog')) console.log('Catalog', r.status())
    })
    const url = vite.resolvedUrls.local[0]
    await milestone(page, vite.resolvedUrls.local[0].replace(/\/$/, ''), {
      invalidate: () => query('update works set title=title where id=0'),
      sync: publish,
      stop,
      start: () => start(media, port),
    })
    const gallery = await browser.newPage({ reducedMotion: 'reduce' })
    const capture = async (name) => {
      if (!process.env.NDV_EVIDENCE) return
      await gallery.evaluate(() => globalThis.document.fonts.ready)
      await gallery.screenshot({
        path: resolve(process.env.NDV_EVIDENCE, name + '.png'),
        animations: 'disabled',
      })
    }
    await gallery.setViewportSize({ width: 390, height: 844 })
    let release
    const gate = new Promise((resolve) => {
      release = resolve
    })
    await gallery.route(
      '**/api/v1/catalog',
      async (route) => {
        await gate
        await route.continue()
      },
      { times: 1 },
    )
    await gallery.goto(url, { waitUntil: 'commit' })
    await gallery.locator('.catalog-loading').waitFor()
    await capture('loading')
    release()
    await gallery.locator('.deck h1').waitFor()
    const ready = () =>
      gallery.evaluate(async () => {
        for (const img of globalThis.document.images) {
          img.loading = 'eager'
          await img.decode()
        }
      })
    await ready()
    await capture('mobile')
    await gallery.setViewportSize({ width: 1440, height: 900 })
    await ready()
    await capture('desktop')
    await gallery.setViewportSize({ width: 390, height: 844 })
    await gallery.goto(url + '#/collections/winter-watch')
    await gallery.getByRole('link', { name: 'Preview Holly Archer' }).click()
    const action = gallery.locator('.editor [data-act=jpg]')
    await action.waitFor()
    // Hold the real download request until the server has stopped.
    await gallery.route(
      '**/media/v1/*-download-*.webp',
      async (route) => {
        await stop()
        await route.continue()
      },
      { times: 1 },
    )
    await action.click()
    await gallery.getByText(/Could not create/).waitFor()
    assert.equal(
      await gallery.evaluate(() => globalThis.localStorage.getItem('ndv.requests')),
      null,
    )
    await gallery.getByLabel('Back from preview').click()
    await gallery.locator('.editor').waitFor({ state: 'detached' })
    await gallery.reload()
    await gallery.locator('.catalog-note').waitFor()
    await ready()
    await gallery.evaluate(() => globalThis.scrollTo(0, 0))
    await capture('degraded')
    await start(media, port)
    await gallery.locator('.catalog-note button').click()
    await gallery.locator('.cover img[src^="/media/v1/"]').waitFor()
    await ready()
    await gallery.evaluate(() => globalThis.scrollTo(0, 0))
    await capture('recovery')
    if (process.env.NDV_FIREFOX) {
      const fox = await fromApp('@playwright/test').firefox.launch()
      try {
        const tab = await fox.newPage()
        await tab.goto(url + '#/wallpapers?art=holly-archer')
        const saved = Promise.race([
          tab.waitForEvent('download').then(async (f) => readFile(await f.path())),
          tab.waitForEvent('popup').then(async (child) => {
            await child.waitForURL(/^file:.*\/Holly%20Archer(-[0-9]+)?[.]webp$/)
            return readFile(new URL(child.url()))
          }),
        ])
        await tab.getByText('Original WebP').click()
        assert.deepEqual(
          await saved,
          await readFile('../app/public/media/holly-archer-v1-download.webp'),
        )
        console.log('Firefox verified WebP download')
      } finally {
        await fox.close()
      }
    }
    console.log('Shutdown during export and recovery passed')
    const revised = structuredClone(live)
    revised.works[0].title = 'Revised Moonveil'
    await load(revised)
    await publish()
    await gallery.goto(url + '#/wallpapers?sort=oldest')
    await gallery.reload()
    const revisedCard = gallery.getByLabel('Save Revised Moonveil')
    await revisedCard.waitFor()
    const cacheRevision = (corrupt = false) =>
      gallery.evaluate(
        (change) =>
          new Promise((done, fail) => {
            const open = globalThis.indexedDB.open('ndv.public')
            open.onsuccess = () => {
              const db = open.result
              const tx = db.transaction('snapshots', 'readwrite')
              const store = tx.objectStore('snapshots')
              const read = store.getAll()
              read.onsuccess = () => {
                const record = read.result[0]
                if (change) store.put({ ...record, body: '{', revision: '999' }, record.source)
              }
              tx.oncomplete = () => {
                db.close()
                done(read.result[0].revision)
              }
              tx.onabort = () => fail(tx.error)
            }
          }),
        corrupt,
      )
    assert.equal(await cacheRevision(true), '2')
    await gallery.reload()
    await revisedCard.waitFor()
    assert.equal(await cacheRevision(), '2')
    await query('update works set title=title where id=0')
    const partial = (r) =>
      r.request().url().includes('/0-thumb-') ? r.continue() : r.fulfill({ status: 503 })
    await gallery.route('**/media/v1/**', partial)
    await gallery.reload()
    await gallery.locator('.grid img[src^="./"]').first().waitFor()
    await ready()
    await capture('partial-mobile')
    await gallery.setViewportSize({ width: 1440, height: 900 })
    await ready()
    await capture('partial-desktop')
    await gallery.unroute('**/media/v1/**', partial)
    await gallery.goto(url + '#/collections/not-here')
    await gallery.reload()
    await gallery.getByText('This link is temporarily unavailable.').waitFor()
    await capture('missing')
    await publish()
    const validated = gallery.waitForResponse(
      (r) => r.url().endsWith('/api/v1/catalog') && r.status() === 304,
    )
    await gallery.locator('.catalog-note button').click()
    await validated
    await gallery.waitForURL(/#\/collections$/)
    await stop()
    // A separate, freshly imported database replaces revision 2 on the same origin.
    await fixture(async (replacement) => {
      assert.ok((await replacement.sync({ apply: true })).ready)
      await replacement.start(replacement.media, port)
      await gallery.goto(url + '#/wallpapers?sort=oldest')
      await gallery.reload()
      await gallery.getByLabel('Save Moonveil', { exact: true }).waitFor()
      assert.equal(await cacheRevision(), '1')
      assert.equal(await gallery.locator('.catalog-note').count(), 0)
      await ready()
      await capture('rollback')
    })
    console.log('Corrupt cache, partial media outage, 304 and PostgreSQL replacement passed')
  } finally {
    await browser.close()
    await vite.close()
  }
})
