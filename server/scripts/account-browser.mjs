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
const status = (p, name) =>
  expect(p.locator('.viewer')).toHaveAttribute('title', new RegExp(' · ' + name + '$'), {
    timeout: 15000,
  })
const check = async (p) => {
  const result = await new AxeBuilder({ page: p }).include('[role=dialog]').analyze()
  assert.deepEqual(
    result.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    [],
  )
}
async function capture(p, label) {
  if (!shots && !['signin', 'register', 'import', 'conflict'].includes(label)) return
  const size = p.viewportSize()
  for (const [width, height] of [
    [320, 568],
    [320, 680],
    [360, 640],
    [375, 667],
    [390, 844],
    [430, 932],
    [768, 1024],
    [1440, 900],
    [1920, 1080],
    [844, 390],
  ]) {
    await p.setViewportSize({ width, height })
    await p.evaluate(() => document.fonts.ready)
    await p.waitForTimeout(100)
    const overflow = await p.evaluate(() =>
      [document.documentElement, ...document.querySelectorAll('[role=dialog]')].some(
        (el) => el.scrollWidth > el.clientWidth + 1,
      ),
    )
    assert.ok(!overflow, label + ' at ' + width)
    if ([390, 1440].includes(width) && (await p.getByRole('dialog').count())) await check(p)
    if (shots)
      await p.screenshot({
        path: resolve(shots, label + '-' + width + '-' + height + '.png'),
        animations: 'disabled',
      })
  }
  await p.setViewportSize(size)
}
async function login(p, username, password, register = false) {
  await p.locator('.viewer').click()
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
}
const read = (p) => p.evaluate(async () => (await fetch('/api/v1/me/library')).json())
const refresh = (p) => p.evaluate(() => window.dispatchEvent(new Event('focus')))
const go = (p, path) => p.goto(origin + '/#/' + path)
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
    if (value)
      isolated =
        engine === webkit &&
        !!process.env.NDV_ACCEPTANCE &&
        !(await p.evaluate(() => window.navigator.onLine))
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
  const errors = []
  p.on('pageerror', (err) => errors.push(err.message))
  try {
    await go(p, 'wallpapers')
    await status(p, 'Guest')
    await shot('guest')
    await click(p, 'Collapse sidebar')
    await shot('compact')
    await click(p, 'Expand sidebar')
    await p.locator('.viewer').focus()
    await p.keyboard.press('Enter')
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
    await p.keyboard.press('Escape')
    await expect(p.locator('.viewer')).toBeFocused()
    await click(p, 'Save Moonveil')
    await go(p, 'favorites')
    for (const name of ['Night', 'Recent']) {
      await click(p, 'New folder')
      await p.getByLabel('Folder name').fill(name)
      await click(p, 'Create')
    }
    await go(p, 'collections/winter-watch')
    await click(p, 'Save collection')
    await login(p, user, password, true)
    await p.getByText('Merge libraries').waitFor()
    await shot('import')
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
    await p.locator('.viewer').click()
    await shot('menu')
    await p.locator('.account summary').click()
    await expect(p.locator('.account time')).toBeVisible()
    await shot('exact')
    await p.locator('.account summary').click()
    await click(p, 'Account settings')
    await shot('settings')
    await click(p, 'Review device library')
    await expect(
      p.getByText('This device library has already been merged.', { exact: false }).first(),
    ).toBeAttached()
    assert.deepEqual(await read(p), merged)
    await click(p, 'Back')
    await click(p, 'Sign out')
    await shot('logout')
    await p.keyboard.press('Escape')
    const peer = await browser.newPage()
    await go(peer, 'wallpapers')
    await login(peer, user, password)
    await click(peer, 'Save Holly Archer')
    await expect.poll(async () => (await read(peer)).saved).toContain(10001)
    await sync(p)
    await expect(p.getByRole('button', { name: 'Save Holly Archer', exact: true })).toBeVisible()
    // Two independent cookie jars synchronise a folder and its membership in both directions.
    await go(peer, 'favorites')
    await click(peer, 'Select')
    await click(peer, 'Select Myth Holly Archer')
    await click(peer, 'Add to folder')
    await peer.getByLabel('Folder name').fill('Winter')
    await click(peer, 'Create')
    await expect.poll(async () => (await read(peer)).folders.at(-1)?.ids).toEqual([10001])
    await sync(p)
    await expect(p.locator('.folders')).toContainText('Winter')
    await go(p, 'collections/winter-watch')
    await click(p, 'Save collection')
    await expect.poll(async () => (await read(p)).bookmarks).toEqual([])
    await sync(peer)
    await go(peer, 'collections/winter-watch')
    await click(peer, 'Save collection')
    await expect.poll(async () => (await read(peer)).bookmarks).toEqual(['winter-watch'])
    await sync(p)
    await expect(p.getByRole('button', { name: 'Save collection', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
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
    await click(p, 'Save Moonveil')
    await status(p, 'Syncing…')
    await p.locator('.viewer').click()
    await shot('syncing')
    await p.keyboard.press('Escape')
    await click(p, 'Undo')
    gate.resolve()
    await status(p, 'Synced')
    await expect.poll(async () => (await read(p)).saved).toContain(0)
    await status(p, 'Synced')
    await sync(peer)
    await setOffline(true)
    await status(p, 'Offline')
    await click(p, 'Save Moonveil')
    await p.locator('.viewer').click()
    await p.getByText('1 pending change', { exact: true }).waitFor()
    await shot('offline')
    await p.keyboard.press('Escape')
    await click(peer, 'Save Moonveil')
    await expect.poll(async () => (await read(peer)).saved).not.toContain(0)
    await setOffline(false)
    await status(p, 'Action required')
    await p.locator('.viewer').click()
    await click(p, 'Review changes')
    await shot('conflict')
    await click(p, 'Keep account version')
    await status(p, 'Synced')
    await p.keyboard.press('Escape')
    // Undo an unsent change without an HTTP write.
    await setOffline(true)
    await status(p, 'Offline')
    await click(p, 'Save Moonveil')
    await click(p, 'Undo')
    await expect(p.getByRole('button', { name: 'Save Moonveil', exact: true })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    await setOffline(false)
    await sync(p)
    await stop()
    await click(p, 'Save Moonveil')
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
    await p.locator('.viewer').click()
    await click(p, 'Account settings')
    await click(p, 'Sign out everywhere')
    await shot('everywhere')
    await p.locator('.account .primary').click()
    await status(p, 'Guest')
    await refresh(peer)
    await status(peer, 'Session expired')
    assert.deepEqual(errors, [])
  } catch (e) {
    console.log(engine.name(), errors, (await p.locator('body').innerText()).slice(-700))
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
    await click(p, 'Save Moonveil')
    await status(p, 'Offline')
    await other.locator('.viewer').click()
    await other.getByText('1 pending change', { exact: true }).waitFor()
    await click(other, 'Sign out')
    if (shots) await capture(other, 'pending')
    await click(other.locator('.account'), 'Sign out and keep changes')
    await status(p, 'Session expired')
    await expect(p.getByRole('button', { name: 'Save Moonveil', exact: true })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    await login(other, 'clean_bob', password, true)
    await status(p, 'Synced')
    assert.deepEqual((await read(p)).saved, [])
    await expect(p.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0)
    await context.close()
    context = await launch()
    p = await context.newPage()
    await go(p, 'wallpapers')
    await status(p, 'Synced')
    await p.locator('.viewer').click()
    await click(p, 'Sign out')
    await click(p.locator('.account'), 'Sign out')
    await status(p, 'Guest')
    await login(p, 'queued_alice', password)
    assert.deepEqual((await read(p)).saved, [0])
    const peer = await context.newPage()
    await go(peer, 'favorites')
    await status(peer, 'Synced')
    await go(p, 'favorites')
    await click(p, 'New folder')
    await p.getByLabel('Folder name').fill('Light')
    await click(p, 'Create')
    await status(p, 'Synced')
    await expect(peer.locator('.folders')).toContainText('Light')
    await peer.locator('.folders').getByText('Light').click()
    await click(p, 'Rename')
    await p.getByLabel('New folder name').fill('New light')
    await click(p.locator('form:visible').last(), 'Save')
    await expect(peer.locator('.folders')).toContainText('New light')
    const phone = await context.browser().newPage()
    await go(phone, 'favorites')
    await login(phone, 'queued_alice', password)
    await phone.locator('.folders').getByText('New light').click()
    await peer.close()
    const rename = async (page, value) => {
      await click(page, 'Rename')
      await page.getByLabel('New folder name').fill(value)
      await click(page.locator('.panel'), 'Save')
    }
    await context.setOffline(true)
    await status(p, 'Offline')
    await rename(p, 'Desk')
    await rename(phone, 'Mobile')
    await expect.poll(async () => (await read(phone)).folders[0]?.name).toBe('Mobile')
    await context.setOffline(false)
    await status(p, 'Action required')
    await p.locator('.viewer').click()
    await click(p, 'Review changes')
    await click(p, 'Keep account version')
    await status(p, 'Synced')
    await p.keyboard.press('Escape')
    await expect(p.locator('.folders')).toContainText('Mobile')
    await context.setOffline(true)
    await status(p, 'Offline')
    await rename(p, 'Offline')
    await click(phone, 'Delete folder and keep favorites')
    await expect.poll(async () => (await read(phone)).folders.length).toBe(0)
    await context.setOffline(false)
    await status(p, 'Action required')
    await p.locator('.viewer').click()
    await click(p, 'Review changes')
    await click(p, 'Keep account version')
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
        await click(tab, 'Save Moonveil')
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
