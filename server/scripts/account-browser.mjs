/* global window, document, IDBFactory, IDBObjectStore, indexedDB */
import { fromApp, origin, stack } from './account-stack.mjs'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
const { chromium, firefox, webkit, expect } = fromApp('@playwright/test')
const { default: AxeBuilder } = fromApp('@axe-core/playwright')
const shots = process.env.NDV_ACCOUNT_SHOTS
const click = (p, name) => p.getByRole('button', { name, exact: true }).click()
const heart = (p, id = 0) => p.locator('[data-save="' + id + '"]')
const bookmark = (p) => p.locator('.collection .series button[aria-pressed]')
const folders = (p) => p.locator('.parts').getByRole('link', { name: 'Folders', exact: true })
async function openAccount(p) {
  await p.locator('.viewer').click()
  await p.locator('.account').waitFor()
}
async function leaveAccount(p) {
  await p.keyboard.press('Escape')
  await expect(p.locator('.account')).toHaveCount(0)
}
async function keepAccount(p) {
  await click(p, 'Keep account version')
  await click(p.getByRole('dialog'), 'Discard')
}
const status = (p, name) =>
  expect(p.locator('.viewer')).toHaveAttribute('title', new RegExp(' · ' + name + '$'), {
    timeout: 15000,
  })
const check = async (p) => {
  const scope = (await p.getByRole('dialog').count()) ? 'dialog[open]' : '.profile'
  // Scan the visible state after the dialog and button transitions finish.
  await p.locator(scope).evaluate(async (panel) => {
    await document.fonts.ready
    await new Promise((resolve) => window.requestAnimationFrame(resolve))
    await Promise.allSettled(
      panel.getAnimations({ subtree: true }).map((animation) => animation.finished),
    )
  })
  const result = await new AxeBuilder({ page: p }).include(scope).analyze()
  assert.deepEqual(
    result.violations.map((v) => [v.id, v.nodes.map((n) => [n.target, n.failureSummary])]),
    [],
  )
}
async function capture(p, label) {
  if (!shots && !['signin', 'register', 'import', 'conflict'].includes(label)) return
  const size = p.viewportSize()
  for (const [width, height] of [
    [320, 568],
    [320, 680],
    [360, 800],
    [360, 640],
    [375, 667],
    [390, 844],
    [393, 852],
    [412, 915],
    [430, 932],
    [768, 1024],
    [1024, 768],
    [1366, 768],
    [1440, 900],
    [1920, 1080],
    [2560, 1440],
    [3440, 1440],
    [844, 390],
  ]) {
    await p.setViewportSize({ width, height })
    await p.evaluate(() => document.fonts.ready)
    await p.waitForTimeout(100)
    const overflow = await p.evaluate(() =>
      [document.documentElement, ...document.querySelectorAll('.account,dialog[open]')].some(
        (el) => el.scrollWidth > el.clientWidth + 1,
      ),
    )
    assert.ok(!overflow, label + ' at ' + width)
    if ([390, 1440].includes(width) && (await p.locator('.account').count())) await check(p)
    if (shots)
      await p.screenshot({
        path: resolve(shots, label + '-' + width + '-' + height + '.png'),
        animations: 'disabled',
      })
  }
  await p.setViewportSize(size)
}
async function login(p, username, password, register = false, review = false) {
  await status(p, 'Guest')
  await openAccount(p)
  const form = p.locator('.account form')
  await form.waitFor()
  if (register) {
    await click(p, 'Create account')
    await form.getByLabel('Username').fill(username)
    await form.locator('input').nth(1).fill(password)
    await form.locator('input').nth(2).fill(password)
    await click(p, 'Create account')
    await p.locator('.account').getByText('Request accepted. Try signing in.').waitFor()
  }
  await form.getByLabel('Username').fill(username)
  await form.locator('input').nth(1).fill(password)
  await click(form, 'Sign in')
  await status(p, 'Synced')
  if (!review) await leaveAccount(p)
}
const read = (p) => p.evaluate(async () => (await fetch('/api/v1/me/library')).json())
const refresh = (p) => p.evaluate(() => window.dispatchEvent(new Event('focus')))
const go = async (p, path) => {
  // Sync scenarios use the earliest fixtures, even after newer releases fill the first batch.
  await p.goto(origin + '/#/' + (path === 'wallpapers' ? 'wallpapers?sort=oldest' : path))
  // Hash navigation can complete before the lazy route replaces the old page.
  const page = path.startsWith('favorites')
    ? 'saved'
    : path.startsWith('collections/')
      ? 'collection'
      : 'gallery'
  await p.locator('.world.on-' + page).waitFor()
}
const sync = async (p) => {
  const done = p.waitForResponse((r) => r.url().endsWith('/me/library'))
  await refresh(p)
  await done
  await status(p, 'Synced')
}
async function exercise(engine, { start, stop }) {
  const browser = await engine.launch()
  const password = randomBytes(18).toString('hex'),
    user = 'alice_' + engine.name()
  const context = await browser.newContext({
    viewport: { width: 1440, height: 920 },
    reducedMotion: 'reduce',
  })
  const p = await context.newPage()
  // WebKit can already report offline on a Docker internal network without
  // a default route. Verify actual transport failure before supplying the
  // transition event that cannot occur when the initial state is offline.
  let isolated = false
  async function setOffline(value) {
    // Returning from Account remounts the gallery. Let the current card
    // finish loading before interrupting transport for journal edits.
    if (value) {
      await heart(p).scrollIntoViewIfNeeded()
      await p.locator('[data-work="0"] .picture:not(.loading, .failed) img').waitFor()
      isolated =
        engine === webkit &&
        !!process.env.NDV_ACCEPTANCE &&
        !(await p.evaluate(() => window.navigator.onLine))
    }
    await context.setOffline(value)
    if (!isolated) return
    const reachable = await p.evaluate(async () => {
      try {
        return (await fetch('/health/live', { cache: 'no-store' })).ok
      } catch {
        return false
      }
    })
    assert.equal(reachable, !value)
    console.log(
      'Docker WebKit initial offline state, verified transport and simulated event',
      value,
    )
    await p.evaluate((type) => window.dispatchEvent(new Event(type)), value ? 'offline' : 'online')
  }
  const shot = async (label) => {
    if (engine === chromium) await capture(p, label)
  }
  p.setDefaultTimeout(10000)
  // Vite may still be pre-bundling Vue and the icon package on a cold CI runner.
  p.setDefaultNavigationTimeout(60000)
  const errors = []
  p.on('pageerror', (err) => errors.push(err.message))
  try {
    await go(p, 'wallpapers')
    await status(p, 'Guest')
    await shot('guest')
    const desktop = p.viewportSize()
    await p.setViewportSize({ width: 390, height: 844 })
    await expect(p.locator('.viewer')).toBeInViewport()
    await shot('compact')
    await p.setViewportSize(desktop)
    await p.locator('.viewer').focus()
    await p.keyboard.press('Enter')
    await p.locator('.account form').waitFor()
    await check(p)
    await shot('signin')
    await click(p, 'Create account')
    await shot('register')
    if (engine === chromium) {
      const size = p.viewportSize()
      await p.setViewportSize({ width: 320, height: 300 })
      const form = p.locator('.account form')
      const confirm = form.locator('input').last()
      await form.getByLabel('Username').fill('x'.repeat(32))
      await form.locator('input').nth(1).fill(password)
      await confirm.focus()
      await confirm.press('Enter')
      await expect(form.getByRole('alert')).toBeInViewport()
      await expect(confirm).toBeInViewport()
      await expect(form.locator('.primary')).toBeInViewport()
      if (shots)
        await p.screenshot({ path: resolve(shots, 'keyboard.png'), animations: 'disabled' })
      await form.getByLabel('Username').fill('')
      await p.setViewportSize(size)
    }
    await leaveAccount(p)
    await expect(p.locator('.viewer')).toBeFocused()
    await heart(p).click()
    await go(p, 'favorites')
    for (const name of ['Night', 'Recent']) {
      await click(p, 'New folder')
      await p.getByRole('dialog').getByRole('textbox').fill(name)
      await click(p, 'Create')
    }
    await go(p, 'collections/winter-watch')
    await bookmark(p).click()
    await login(p, user, password, true, true)
    await p.getByText('Merge libraries').waitFor()
    await shot('import')
    await click(p, 'Decide later')
    await expect(p.getByRole('button', { name: 'Merge libraries' })).toHaveCount(0)
    assert.deepEqual((await read(p)).saved, [])
    await click(p, 'Review guest library')
    await click(p, 'Keep separate')
    await expect(p.getByRole('button', { name: 'Merge libraries' })).toHaveCount(0)
    await p.reload()
    await status(p, 'Synced')
    await click(p, 'Review guest library')
    await p.getByText('Merge libraries').waitFor()
    assert.deepEqual((await read(p)).saved, [])
    const lost = Promise.withResolvers()
    await p.route(
      '**/library/operations',
      async (route) => {
        const r = await route.fetch()
        assert.equal(r.status(), 200)
        lost.resolve()
        await route.abort()
      },
      { times: 1 },
    )
    await click(p, 'Merge libraries')
    await lost.promise
    await p.reload()
    await status(p, 'Synced')
    const merged = await read(p)
    assert.deepEqual(merged.saved, [0])
    assert.deepEqual(merged.bookmarks, ['winter-watch'])
    assert.deepEqual(
      merged.folders.map((f) => f.name),
      ['Night', 'Recent (2)'],
    )
    await expect(p.getByRole('dialog')).toHaveCount(0)
    console.log(user, 'interrupted import passed')
    await go(p, 'favorites')
    await shot('signed')
    await openAccount(p)
    await shot('menu')
    await p.locator('.account summary').click()
    await expect(p.locator('.account time')).toBeVisible()
    await shot('exact')
    await p.locator('.account summary').click()
    await click(p, 'Account settings')
    await shot('settings')
    await click(p, 'Review guest library')
    await expect(
      p.getByText('This device library has already been merged.', { exact: false }).first(),
    ).toBeAttached()
    assert.deepEqual(await read(p), merged)
    await click(p, 'Back')
    await click(p, 'Sign out')
    await shot('logout')
    await check(p)
    await p.keyboard.press('Escape')
    await expect(p.getByRole('dialog')).toHaveCount(0)
    await leaveAccount(p)
    const peer = await browser.newPage()
    await go(peer, 'wallpapers')
    await login(peer, user, password)
    await heart(peer, 10001).click()
    await expect.poll(async () => (await read(peer)).saved).toContain(10001)
    await sync(p)
    await expect(heart(p, 10001)).toBeVisible()
    await expect(heart(p, 10001)).toHaveAttribute('aria-pressed', 'true')
    await folders(p).click()
    // Two independent cookie jars synchronise a folder and its membership in both directions.
    await go(peer, 'favorites')
    await click(peer, 'Select')
    await click(peer, 'Select Holly Archer')
    await click(peer, 'Add to folder')
    await peer.getByRole('dialog').getByRole('textbox').fill('Winter')
    await click(peer, 'Save artwork')
    await expect.poll(async () => (await read(peer)).folders.at(-1)?.ids).toEqual([10001])
    await sync(p)
    await expect(p.locator('.folders')).toContainText('Winter')
    await go(p, 'collections/winter-watch')
    await bookmark(p).click()
    await expect.poll(async () => (await read(p)).bookmarks).toEqual([])
    await sync(peer)
    await go(peer, 'collections/winter-watch')
    await bookmark(peer).click()
    await expect.poll(async () => (await read(peer)).bookmarks).toEqual(['winter-watch'])
    await sync(p)
    await expect(bookmark(p)).toHaveAttribute('aria-pressed', 'true')
    await go(peer, 'wallpapers')
    await go(p, 'wallpapers')
    const gate = Promise.withResolvers()
    await p.route(
      '**/library/operations',
      async (r) => {
        await gate.promise
        await r.continue()
      },
      { times: 1 },
    )
    await heart(p).click()
    await status(p, 'Syncing…')
    await openAccount(p)
    await shot('syncing')
    await leaveAccount(p)
    await click(p, 'Undo')
    gate.resolve()
    await status(p, 'Synced')
    await expect.poll(async () => (await read(p)).saved).toContain(0)
    await status(p, 'Synced')
    await sync(peer)
    await setOffline(true)
    await status(p, 'Offline')
    await heart(p).click()
    await openAccount(p)
    await p.getByText('1 pending change', { exact: true }).waitFor()
    await shot('offline')
    await leaveAccount(p)
    await heart(peer).click()
    await expect.poll(async () => (await read(peer)).saved).not.toContain(0)
    await setOffline(false)
    await status(p, 'Action required')
    await openAccount(p)
    await click(p, 'Review changes')
    await shot('conflict')
    await keepAccount(p)
    await status(p, 'Synced')
    await leaveAccount(p)
    // Wait for both journal transactions before restoring connectivity.
    // The optimistic heart can flip before IndexedDB has committed the Undo.
    await p.evaluate(async () => {
      window.viewer = (await import('/src/stores/library.ts')).useLibraryStore().viewer
    })
    await expect(heart(p)).toHaveAttribute('aria-pressed', 'false')
    await setOffline(true)
    await status(p, 'Offline')
    await heart(p).click()
    await p.waitForFunction(() => window.viewer.sync.journal.queue[0]?.state === 'queued')
    await click(p, 'Undo')
    await p.waitForFunction(() => !window.viewer.sync.queue.length)
    await expect(heart(p)).toHaveAttribute('aria-pressed', 'false')
    await setOffline(false)
    await sync(p)
    await stop()
    await heart(p).click()
    await expect(p.locator('.viewer')).toHaveAttribute('title', /Offline|Sync failed/)
    await p.reload()
    await expect(p.locator('.viewer')).toHaveAttribute(
      'title',
      /Network error|Unexpected response|Service unavailable/,
    )
    await start()
    await refresh(p)
    await status(p, 'Synced')
    await expect.poll(async () => (await read(p)).saved).toContain(0)
    console.log(user, 'two devices, conflict, offline reload and restart passed')
    await openAccount(p)
    await click(p, 'Account settings')
    await click(p, 'Sign out everywhere')
    await shot('everywhere')
    await click(p.getByRole('dialog'), 'Sign out everywhere')
    await status(p, 'Guest')
    await refresh(peer)
    await status(peer, 'Session expired')
    await openAccount(peer)
    await expect(peer.getByRole('heading', { name: 'Session expired' })).toBeVisible()
    await expect(peer.locator('.account form')).toBeVisible()
    assert.deepEqual(errors, [])
  } catch (e) {
    console.log(engine.name(), p.url(), errors, (await p.locator('body').innerText()).slice(-700))
    throw e
  } finally {
    await browser.close()
  }
}
async function isolation() {
  const dir = await mkdtemp(resolve('node_modules/profile-'))
  const password = randomBytes(20).toString('hex')
  const launch = () =>
    chromium.launchPersistentContext(dir, {
      viewport: { width: 390, height: 844 },
      reducedMotion: 'reduce',
    })
  let context = await launch()
  try {
    let p = await context.newPage()
    await go(p, 'wallpapers')
    await status(p, 'Guest')
    await login(p, 'queued_alice', password, true)
    const other = await context.newPage()
    await go(other, 'favorites')
    await status(other, 'Synced')
    await p.route('**/library/operations', (route) => route.abort())
    await heart(p).click()
    await status(p, 'Offline')
    await openAccount(other)
    await other.getByText('1 pending change', { exact: true }).waitFor()
    await click(other, 'Sign out')
    if (shots) await capture(other, 'pending')
    await other.route('**/library/operations', (route) => route.abort())
    await click(other.getByRole('dialog'), 'Sync first')
    await expect(other.getByRole('dialog')).toHaveCount(0)
    await other.getByText('1 pending change', { exact: true }).waitFor()
    await click(other, 'Sign out')
    await click(other.getByRole('dialog'), 'Sign out and keep changes')
    await status(p, 'Session expired')
    await expect(heart(p)).toHaveAttribute('aria-pressed', 'false')
    await login(other, 'clean_bob', password, true)
    await status(p, 'Synced')
    assert.deepEqual((await read(p)).saved, [])
    await expect(p.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0)
    await context.close()
    context = await launch()
    p = await context.newPage()
    await go(p, 'wallpapers')
    await status(p, 'Synced')
    // A returning user must be able to open the status page for the first time offline.
    await context.setOffline(true)
    await status(p, 'Offline')
    await openAccount(p)
    await expect(p.getByRole('heading', { name: 'Offline' })).toBeVisible()
    await context.setOffline(false)
    await status(p, 'Synced')
    await click(p, 'Sign out')
    await click(p.getByRole('dialog'), 'Sign out')
    await status(p, 'Guest')
    await login(p, 'queued_alice', password)
    assert.deepEqual((await read(p)).saved, [0])
    const peer = await context.newPage()
    await go(peer, 'favorites?view=folders')
    await status(peer, 'Synced')
    await go(p, 'favorites')
    await click(p, 'New folder')
    await p.getByRole('dialog').getByRole('textbox').fill('Light')
    await click(p, 'Create')
    await status(p, 'Synced')
    await expect(peer.locator('.folders')).toContainText('Light')
    await peer.locator('.folders').getByText('Light').click()
    await p.locator('.folders').getByText('Light').click()
    await click(p, 'Rename')
    await p.getByRole('dialog').getByRole('textbox').fill('New light')
    await click(p.getByRole('dialog'), 'Rename')
    await expect(peer.getByRole('heading', { name: 'New light' })).toBeVisible()
    const phone = await context.browser().newPage()
    await go(phone, 'favorites?view=folders')
    await login(phone, 'queued_alice', password)
    await phone.locator('.folders').getByText('New light').click()
    await peer.close()
    const rename = async (page, value) => {
      await click(page, 'Rename')
      await page.getByRole('dialog').getByRole('textbox').fill(value)
      await click(page.getByRole('dialog'), 'Rename')
    }
    await context.setOffline(true)
    await status(p, 'Offline')
    await rename(p, 'Desk')
    await rename(phone, 'Mobile')
    await expect.poll(async () => (await read(phone)).folders[0]?.name).toBe('Mobile')
    await context.setOffline(false)
    await status(p, 'Action required')
    await openAccount(p)
    await click(p, 'Review changes')
    await keepAccount(p)
    await status(p, 'Synced')
    await leaveAccount(p)
    await expect(p.getByRole('heading', { name: 'Mobile' })).toBeVisible()
    await context.setOffline(true)
    await status(p, 'Offline')
    await rename(p, 'Offline')
    await click(phone, 'Delete folder')
    await click(phone.getByRole('dialog'), 'Delete')
    await expect.poll(async () => (await read(phone)).folders.length).toBe(0)
    await context.setOffline(false)
    await status(p, 'Action required')
    await openAccount(p)
    await click(p, 'Review changes')
    await keepAccount(p)
    await status(p, 'Synced')
    assert.deepEqual((await read(p)).folders, [])
    await phone.close()
    console.log('Alice/Bob isolation, two tabs, persistent Chromium restart and re-login passed')
  } finally {
    await context.close()
    await rm(dir, { recursive: true, force: true, maxRetries: 4 })
  }
}

async function storage() {
  const browser = await chromium.launch()
  try {
    const password = randomBytes(20).toString('hex')
    const p = await (await browser.newContext()).newPage()
    await go(p, 'wallpapers')
    await status(p, 'Guest')
    await login(p, 'storage_user', password, true)
    for (const mode of ['unavailable', 'slow', 'quota', 'local', 'damaged']) {
      const tab = await p.context().newPage()
      tab.on('pageerror', (err) => console.log(mode, err.stack))
      await tab.addInitScript((mode) => {
        if (mode === 'local')
          Object.defineProperty(window, 'localStorage', {
            get() {
              throw Error('disabled')
            },
          })
        if (mode === 'slow' || mode === 'unavailable') {
          const open = IDBFactory.prototype.open
          IDBFactory.prototype.open = function (name, ...args) {
            if (name === 'ndv-account-v1') {
              if (mode === 'slow') return {}
              throw Error('disabled')
            }
            return open.call(this, name, ...args)
          }
        }
        if (mode === 'quota') {
          const put = IDBObjectStore.prototype.put
          IDBObjectStore.prototype.put = function (...args) {
            if (this.name === 'records') throw new DOMException('Full', 'QuotaExceededError')
            return put.apply(this, args)
          }
        }
      }, mode)
      if (mode === 'damaged')
        await p.evaluate(async () => {
          const owner = (await fetch('/api/v1/me')).headers.get('X-NDV-Owner')
          await new Promise((resolve) => {
            const request = indexedDB.open('ndv-account-v1')
            request.onsuccess = () => {
              const tx = request.result.transaction('records', 'readwrite')
              tx.objectStore('records').put({ broken: true }, owner + ':log')
              tx.oncomplete = () => {
                request.result.close()
                resolve()
              }
            }
          })
        })
      await go(tab, 'wallpapers')
      await status(tab, mode === 'local' ? 'Synced' : 'Sync failed')
      if (mode !== 'local') {
        await heart(tab).click()
        assert.deepEqual((await read(tab)).saved, [])
      }
      await tab.close()
    }
    console.log(
      'Storage failures, timeout, quota, unavailable localStorage and damaged journal passed',
    )
  } finally {
    await browser.close()
  }
}
await stack(async (api) => {
  for (const engine of [chromium, firefox, webkit]) await exercise(engine, api)
  await isolation()
  await storage()
})
