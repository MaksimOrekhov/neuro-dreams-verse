/* global indexedDB,window */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { fromApp, origin, stack } from '../account-stack.mjs'
const { chromium, firefox, webkit, expect } = fromApp('@playwright/test')
async function snapshot(page, damage = false) {
  return page.evaluate(
    (damage) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('ndv.public')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction('snapshots', 'readwrite')
          const store = tx.objectStore('snapshots')
          const keys = store.getAllKeys(),
            rows = store.getAll()
          keys.onsuccess = () => {
            if (damage) for (const key of keys.result) store.put({ body: '{' }, key)
          }
          tx.oncomplete = () => {
            db.close()
            resolve(rows.result[0] ?? null)
          }
          tx.onabort = () => reject(tx.error)
        }
      }),
    damage,
  )
}
async function exercise(engine, real) {
  const browser = await engine.launch()
  const name = engine.name()
  try {
    const p = await browser.newPage({
      viewport: { width: 1366, height: 850 },
      reducedMotion: 'reduce',
    })
    const errors = []
    p.on('pageerror', (e) => errors.push(e.name))
    const shot = async (label) => {
      if (process.env.NDV_SHOTS)
        await p.screenshot({
          path: join(process.env.NDV_SHOTS, name + '-' + label + '.png'),
          animations: 'disabled',
        })
    }
    const note = p.locator('.catalog-note')
    const retry = note.locator('button')
    const cover = p.locator('.exhibit h2')
    const work = real.catalog.works[0],
      release = real.catalog.releases[0]
    const path = '**/api/v1/catalog'
    const focus = () => p.evaluate(() => window.dispatchEvent(new Event('focus')))
    const newer = { ...real, revision: String(BigInt(real.revision) + 1n) }
    const delivered = Promise.withResolvers()
    let mode = 503,
      calls = 0,
      late
    await p.route(path, async (route) => {
      calls++
      if (mode === 'ok') return route.continue()
      if (mode === 'new') return route.fulfill({ json: newer, headers: { etag: '"new"' } })
      if (mode === 'timeout') {
        await new Promise((resolve) => {
          late = resolve
        })
        await route.fulfill({ json: real, headers: { etag: '"old"' } }).catch(() => {})
        delivered.resolve()
        return
      }
      if (typeof mode === 'number') return route.fulfill({ status: mode })
      return route.fulfill({
        body: mode,
        contentType: 'application/json',
        headers: { etag: '"bad"' },
      })
    })
    async function failure(text) {
      await expect(note).toBeVisible({ timeout: 9000 })
      await expect(retry).toHaveAttribute('aria-disabled', 'false', { timeout: 9000 })
      await expect(note).toContainText(text)
      await expect(p.locator('main').first()).toBeVisible()
      assert.deepEqual(errors, [])
    }
    async function recover() {
      mode = 'ok'
      await retry.click()
      await expect(note).toHaveCount(0)
    }
    await p.goto(origin + '/#/collections')
    await failure('temporarily unavailable')
    await shot('cold-503')
    await recover()
    await expect(cover).toHaveCount(real.catalog.releases.length)
    await expect.poll(async () => (await snapshot(p))?.revision).toBe(real.revision)
    await snapshot(p, true)
    await p.reload()
    await expect(cover).toHaveCount(real.catalog.releases.length)
    await expect.poll(async () => (await snapshot(p))?.revision).toBe(real.revision)
    await shot('before')
    const cached = await snapshot(p)
    mode = '{'
    await focus()
    await failure('saved version')
    await shot('bad-json')
    for (const fault of [500, 503, '{"catalog":{"works":[]}}', 'timeout']) {
      const before = calls
      mode = fault
      await retry.click()
      await expect.poll(() => calls).toBeGreaterThan(before)
      await failure('saved version')
      assert.deepEqual(await snapshot(p), cached)
      await expect(cover).toHaveCount(real.catalog.releases.length)
    }
    mode = 'new'
    await retry.click()
    await expect(note).toHaveCount(0)
    late()
    await delivered.promise
    assert.equal((await snapshot(p)).revision, newer.revision)
    assert.equal(new Set(await cover.allTextContents()).size, real.catalog.releases.length)
    await expect(cover).toHaveCount(real.catalog.releases.length)
    await shot('recovered')
    await snapshot(p, true)
    mode = '{'
    await p.reload()
    await failure('temporarily unavailable')
    await shot('both-corrupt')
    await recover()
    await expect(cover).toHaveCount(real.catalog.releases.length)
    const detail = origin + '/#/collections/' + release.slug
    await p.goto(detail)
    const heading = p.getByRole('heading', { name: release.title, exact: true })
    await heading.waitFor()
    mode = 500
    await focus()
    await failure('saved version')
    await heading.waitFor()
    await recover()
    await heading.waitFor()
    await p.goto(origin + '/#/wallpapers?art=' + work.slug)
    const dialog = p.locator('.editor')
    await dialog.locator('[data-act=jpg]:enabled').waitFor()
    mode = 503
    await focus()
    await failure('saved version')
    await expect(dialog.locator('h1')).toHaveText(work.title)
    mode = 'ok'
    await focus()
    await expect(note).toHaveCount(0)
    await expect(dialog.locator('h1')).toHaveText(work.title)
    await p.keyboard.press('Escape')
    await expect.poll(() => p.evaluate(() => localStorage['ndv.recent'])).toBeTruthy()
    const history = await p.evaluate(() => localStorage['ndv.recent'])
    await p.goto(origin + '/#/wallpapers?sort=oldest')
    const card = p.locator('[data-work="' + work.id + '"] img')
    await card.scrollIntoViewIfNeeded()
    const broken = await card.evaluate((img) => new URL(img.currentSrc || img.src).pathname)
    await p.route('**' + broken, (r) => r.fulfill({ status: 503 }))
    await p.goto(origin + '/#/wallpapers?sort=oldest')
    await p.reload()
    const image = p.getByRole('button', { name: 'Retry ' + work.title, exact: true })
    await image.scrollIntoViewIfNeeded()
    await image.waitFor()
    await shot('partial')
    await p.unroute('**' + broken)
    await recover()
    await expect(image).toHaveCount(0)
    assert.equal(await p.evaluate(() => localStorage['ndv.recent']), history)
    await p.evaluate(
      async (body) => {
        window.viewer = (await import('/src/stores/library.ts')).useLibraryStore().viewer
        await window.viewer.change({ action: 'register', body })
        await window.viewer.change({ action: 'login', body })
      },
      { username: 'reader_' + name, password: randomUUID() },
    )
    await expect(p.locator('.viewer')).toHaveAttribute('title', /Synced$/)
    const submit = (command) => p.evaluate((c) => window.viewer.sync.submit([c]), command)
    await submit({ type: 'save', ids: [work.id] })
    await p.waitForFunction(() => window.viewer.sync.base.saved.length)
    await submit({ type: 'createFolder', folderId: randomUUID(), name: 'Reading', ids: [work.id] })
    await p.waitForFunction(() => window.viewer.sync.base.folders.length)
    await p.route('**/library/operations', (r) => r.abort())
    await submit({ type: 'bookmark', releaseId: release.id })
    await p.waitForFunction(() => window.viewer.sync.journal.queue.length === 1)
    const library = () =>
      p.evaluate(() => ({
        saved: window.viewer.sync.base.saved,
        folders: window.viewer.sync.base.folders,
        queue: window.viewer.sync.journal.queue.map((e) => e.operationId),
        history: localStorage['ndv.recent'],
      }))
    const original = await library()
    mode = 503
    await focus()
    await failure('saved version')
    await recover()
    assert.deepEqual(await library(), original)
    await p.unroute('**/library/operations')
    await p.evaluate(() => window.viewer.retry())
    await p.waitForFunction(() => window.viewer.sync.journal.queue.length === 0)
    assert.ok(await p.evaluate((id) => window.viewer.sync.base.bookmarks.includes(id), release.id))
    const count = calls
    await p.waitForTimeout(600)
    assert.equal(calls, count)
    assert.ok(calls < 30)
    assert.equal((await snapshot(p)).revision, real.revision)
    assert.deepEqual(errors, [])
    console.log(
      name,
      'catalog faults, Retry, collection, preview, history and queued changes passed',
      calls,
    )
  } finally {
    await browser.close()
  }
}
await stack(async () => {
  const real = await (await fetch(origin + '/api/v1/catalog')).json()
  for (const engine of [chromium, firefox, webkit]) await exercise(engine, real)
})
