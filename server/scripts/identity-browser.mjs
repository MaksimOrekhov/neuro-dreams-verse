import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { fixture } from '../test/media-fixture.mjs'
import { createApplication } from '../src/application.ts'

const fromApp = createRequire(new URL('../../app/package.json', import.meta.url))
const { chromium, firefox, webkit, expect } = fromApp('@playwright/test')
const { createServer } = await import(pathToFileURL(fromApp.resolve('vite')))
const port = 4197
const origin = 'http://127.0.0.1:' + port
const pageUrl = origin + '/identity.html'

async function exercise(engine, query, role) {
  const name = engine.name()
  const browser = await engine.launch()
  try {
    const context = await browser.newContext({ viewport: { width: 375, height: 812 } })
    context.setDefaultTimeout(15000)
    const page = await context.newPage()
    const peer = await context.newPage()
    const password = randomBytes(20).toString('hex')
    const status = (tab, text) => expect(tab.locator('output')).toHaveText(text, { timeout: 15000 })
    const click = (tab, text) => tab.getByRole('button', { name: text, exact: true }).click()
    async function submit(action, user, expected, value = password) {
      await page.getByLabel('Username').fill(user)
      await page.getByLabel('Password').fill(value)
      const response = page.waitForResponse((r) => r.url().endsWith('/auth/' + action))
      await click(page, action === 'login' ? 'Sign in' : 'Register locally')
      assert.equal((await response).status(), expected)
      await expect(page.getByText('Sign in', { exact: true })).toBeEnabled()
    }
    const gallery = await context.newPage()
    await gallery.goto(origin)
    await gallery.locator('.feature h1').waitFor()
    await gallery.evaluate(() => localStorage.setItem('guest-probe', 'kept'))
    await page.goto(pageUrl)
    await peer.goto(pageUrl)
    await status(peer, 'Signed out')
    await submit('register', name, 202)
    await submit('register', name, 202)
    await submit('login', name, 401, password + 'x')
    await submit('login', name, 200)
    const signed = 'Signed in · ' + name
    await status(page, signed)
    await status(peer, signed)
    const cookie = async () =>
      (await context.cookies(origin + '/api/v1/me')).find((c) => c.name === 'ndv_viewer')
    const first = await cookie()
    assert.ok(
      first?.httpOnly &&
        first.sameSite === 'Strict' &&
        !first.secure &&
        first.path === '/api/v1' &&
        first.expires > Date.now() / 1000,
    )
    assert.equal(
      await page.evaluate(() => globalThis.document.cookie.includes('ndv_viewer')),
      false,
    )
    await submit('login', name, 200)
    assert.ok(first.value !== (await cookie()).value)
    const stored = await context.storageState({ indexedDB: true })
    assert.ok(
      !JSON.stringify(stored.origins).includes(first.value) &&
        !JSON.stringify(stored.origins).includes((await cookie()).value),
    )
    // Deny the disposable role one necessary read to obtain a real 503.
    await query('revoke select(expires_at) on sessions from ' + role)
    try {
      await click(page, 'Retry')
      await status(page, 'Service unavailable · Last seen ' + name)
    } finally {
      await query('grant select(expires_at) on sessions to ' + role)
    }
    await click(page, 'Retry')
    await status(page, signed)
    await context.setOffline(true)
    await click(page, 'Retry')
    await status(page, 'Network error · Last seen ' + name)
    await context.setOffline(false)
    await click(page, 'Retry')
    await status(page, signed)
    await submit('register', name + '2', 202)
    await submit('login', name + '2', 200)
    await status(peer, signed + '2')
    // Hold a copy only inside an isolated disposable browser context.
    // Prove server-side revocation independently of the cookie jar cleanup.
    const replay = await browser.newContext()
    const me = origin + '/api/v1/me'
    await replay.addCookies([await cookie()])
    assert.equal((await replay.request.get(me)).status(), 200)
    const gate = Promise.withResolvers(),
      received = Promise.withResolvers()
    await page.route(
      '**/api/v1/me',
      async (route) => {
        const real = await route.fetch()
        received.resolve(real.status())
        await gate.promise
        await route.fulfill({ response: real })
      },
      { times: 1 },
    )
    await click(page, 'Retry')
    const timer = setTimeout(() => received.reject(Error('Missing delayed /me')), 15000)
    try {
      assert.equal(await received.promise, 200)
    } finally {
      clearTimeout(timer)
    }
    const late = page.waitForResponse((r) => r.url() === me && r.status() === 200)
    try {
      await click(peer, 'Log out')
      await status(peer, 'Signed out')
      await status(page, 'Signed out')
    } finally {
      gate.resolve()
    }
    await late
    await page.waitForLoadState('networkidle')
    await status(page, 'Signed out')
    // Ignore any focus revalidation that started on the previous document.
    let navigated = false
    page.once('framenavigated', () => {
      navigated = true
    })
    const fresh = page.waitForRequest((r) => navigated && r.url() === me)
    await page.reload()
    const response = await (await fresh).response()
    assert.ok(response)
    assert.equal(response.status(), 401)
    assert.ok(response.headers()['x-request-id'])
    assert.match(response.headers()['cache-control'], /no-store/)
    await status(page, 'Signed out')
    assert.equal((await replay.request.get(me)).status(), 401)
    await replay.close()
    console.log(name, 'after delayed 200: reload 401, previous cookie 401')
    // Cross-process cookie stores can lag the response. Never print cookie values.
    await expect.poll(async () => Boolean(await cookie())).toBe(false)
    await submit('login', name, 200)
    await status(peer, signed)
    await click(peer, 'Log out everywhere')
    await status(page, 'Signed out')
    await expect.poll(async () => Boolean(await cookie())).toBe(false)
    await submit('login', name, 200)
    await query(
      "update sessions set created_at=now()-interval '2 hours',expires_at=now()-interval '1 hour'",
    )
    await click(page, 'Retry')
    await status(page, 'Signed out')
    assert.equal(await gallery.evaluate(() => localStorage.getItem('guest-probe')), 'kept')
    console.log(name, 'passed')
  } finally {
    await browser.close()
  }
}
await fixture(async ({ runtime, query, media, sync }) => {
  assert.ok((await sync({ apply: true })).ready)
  for (const engine of [chromium, firefox, webkit]) {
    const api = await createApplication({ ...runtime, media, identity: true, origin }, () => {})
    try {
      await api.listen(0, '127.0.0.1')
      process.env.NDV_IDENTITY = 'loopback'
      process.env.VITE_CATALOG_MODE = 'api'
      process.env.NDV_DEV_API = await api.getUrl()
      const vite = await createServer({
        root: resolve('../app'),
        optimizeDeps: { entries: ['index.html', 'src/identity-page.ts'] },
        server: { host: '127.0.0.1', port, strictPort: true, open: false },
      })
      try {
        await vite.listen()
        await exercise(engine, query, runtime.database.user)
      } finally {
        await vite.close()
      }
    } finally {
      await api.close()
    }
  }
})
