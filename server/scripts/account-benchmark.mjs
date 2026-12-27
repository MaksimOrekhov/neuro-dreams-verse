/* global window, IDBKeyRange, IDBDatabase */
import { fromApp, stack, origin } from './account-stack.mjs'
import { randomBytes } from 'node:crypto'
const { chromium, expect } = fromApp('@playwright/test')

// Measure the visible controls separately from the isolated journal timings.
// Capture activation in the browser so Playwright's polling stays out of the samples.
async function accountUI(browser) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  const password = randomBytes(18).toString('hex')
  const form = page.locator('.account form')
  const viewer = page.locator('#account-key')
  const samples = []
  async function measure(button, target) {
    await button.evaluate((element, selector) => {
      performance.clearMeasures('account-ui')
      element.addEventListener(
        'click',
        () => {
          const start = performance.now()
          function frame() {
            if (window.document.querySelector(selector))
              performance.measure('account-ui', { start })
            else window.requestAnimationFrame(frame)
          }
          window.requestAnimationFrame(frame)
        },
        { once: true },
      )
    }, target)
    await button.click()
    const result = await page.waitForFunction(
      () => performance.getEntriesByName('account-ui')[0]?.duration,
    )
    return Number((await result.jsonValue()).toFixed(2))
  }
  try {
    for (let i = 0; i < 5; i++) {
      await page.goto(origin + '/#/gallery')
      await page.locator('.grid article').first().waitFor()
      await expect(viewer).toHaveAttribute('title', /Guest$/)
      const openMs = await measure(viewer, '.account form input')
      if (!i) {
        await form.getByRole('button', { name: 'Create account' }).click()
        await form.getByLabel('Username').fill('bench_viewer')
        await form.getByLabel('Password', { exact: true }).fill(password)
        await form.getByLabel('Confirm password').fill(password)
        await form.getByRole('button', { name: 'Create account' }).click()
        await form.getByText('Request accepted. Try signing in.').waitFor()
      }
      await form.getByLabel('Username').fill('bench_viewer')
      await form.getByLabel('Password', { exact: true }).fill(password)
      const loginMs = await measure(
        form.getByRole('button', { name: 'Sign in', exact: true }),
        '#account-key[title$="Synced"]',
      )
      await page.locator('.account').getByRole('button', { name: 'Sign out', exact: true }).click()
      const logoutMs = await measure(
        page.getByRole('dialog').getByRole('button', { name: 'Sign out', exact: true }),
        '#account-key[title$="Guest"]',
      )
      samples.push({ openMs, loginMs, logoutMs })
    }
  } finally {
    await page.close()
  }
  console.log(JSON.stringify({ accountUI: samples }))
}
await stack(async ({ query }) => {
  const browser = await chromium.launch({ args: ['--enable-precise-memory-info'] })
  try {
    await accountUI(browser)
    const p = await browser.newPage()
    // Use the standalone dev entry as a same-origin harness, with no gallery listeners.
    await p.goto(origin + '/identity.html')
    await p
      .locator('output')
      .getByText('Signed out')
      .or(p.getByText('Signed out'))
      .first()
      .waitFor()
    await query(`insert into works(id,slug,title,theme,published_at,alt,tint,hair,light,portrait_x,portrait_y,landscape_x,landscape_y)
 select i,'work-'||i,'Test','Myth',current_date,'Alt','#112233','Black','Soft',0,100,33,66 from generate_series(20000,30010) i`)
    for (const n of [10, 100, 1000, 10000]) {
      const metrics = await p.evaluate(
        async ({ n, password }) => {
          const { connect } = await import('/src/account/sync.ts')
          const { batch, preview } = await import('/src/account/model.ts')
          const { records, openJournal, fingerprint } = await import('/src/account/journal.ts')
          const { identity } = await import('/src/identity.ts')
          const results = { n }
          const real = window.fetch
          let calls = 0,
            transactions = 0
          const original = IDBDatabase.prototype.transaction
          IDBDatabase.prototype.transaction = function (...args) {
            transactions++
            return original.apply(this, args)
          }
          window.fetch = (...args) => {
            calls++
            return real(...args)
          }
          const measure = async (label, work) => {
            const before = calls,
              tx = transactions,
              t = performance.now()
            const value = await work()
            results[label] = [
              +(performance.now() - t).toFixed(2),
              calls - before,
              transactions - tx,
            ]
            return value
          }
          let owner
          const client = identity((session) => {
            owner = session.viewer?.owner
          })
          const body = { username: 'bench' + n, password }
          const nothing = () => {}
          await client.change({ action: 'register', body }, nothing)
          const make = () => connect(owner, nothing, nothing, nothing)
          let s
          const wait = async () => {
            const end = performance.now() + 20000
            while (s.busy.value || s.queue.value.length) {
              if (s.problem.value || s.blocked.value || performance.now() > end)
                throw Error(s.problem.value || s.blocked.value || 'Timeout')
              await new Promise((resolve) => setTimeout(resolve, 1))
            }
            if (!s.ready.value) throw Error('Storage unavailable')
          }
          await measure('login', async () => {
            await client.change({ action: 'login', body }, nothing)
            s = make()
            await s.sync(true)
            await wait()
          })
          const saved = Array.from({ length: n }, (_, i) => 20000 + i)
          await measure('import', async () => {
            const backup = { saved, folders: [], bookmarks: [] }
            const plan = preview(backup, s.base.value, new Set(saved), new Set())
            s.submit(batch(plan), { backup, fingerprint: await fingerprint(backup) })
            await wait()
          })
          if (s.base.value.saved.length !== n) throw Error('Incomplete import')
          s.close()
          await measure('populatedLogin', async () => {
            await client.change({ action: 'login', body }, nothing)
            s = make()
            await s.sync(true)
            await wait()
            s.close()
          })
          await measure('restore', async () => {
            await client.refresh()
            s = make()
            await s.sync(true)
            await wait()
          })
          const db = await openJournal()
          await measure('cache', () => records(db, owner).read('cache'))
          await measure('get', async () => {
            const res = await fetch('/api/v1/me/library', { headers: { 'X-NDV-Owner': owner } })
            if ((await res.json()).saved.length !== n) throw Error('GET')
          })
          await measure('save', async () => {
            s.submit([{ type: 'save', ids: [30001] }])
            await wait()
          })
          await measure('bulk', async () => {
            s.submit([{ type: 'unsave', ids: saved.slice(0, 1000) }])
            await wait()
          })
          await measure('bulkSave', async () => {
            s.submit([{ type: 'save', ids: saved.slice(0, 1000) }])
            await wait()
          })
          await measure('cacheWrite', () => records(db, owner).write({ cache: s.base.value }))
          s.pause()
          s.submit([{ type: 'save', ids: [30002] }])
          while (!s.journal.value.queue.length)
            await new Promise((resolve) => setTimeout(resolve, 2))
          s.close()
          await measure('recover', async () => {
            await client.refresh()
            s = make()
            await s.sync(true)
            await wait()
          })
          const response = await fetch('/api/v1/me/library/operations', {
            method: 'POST',
            headers: {
              'X-NDV-Owner': owner,
              'Content-Type': 'application/json',
              'X-NDV-Request': '1',
            },
            body: JSON.stringify({
              operationId: crypto.randomUUID(),
              expectedRevision: s.base.value.revision,
              command: { type: 'save', ids: [30003] },
            }),
          })
          if (!response.ok) throw Error('Peer')
          await measure('conflict', async () => {
            s.submit([{ type: 'save', ids: [30004] }])
            await wait()
          })
          if (![30002, 30003, 30004].every((id) => s.base.value.saved.includes(id)))
            throw Error('Recovery')
          const data = await new Promise((resolve) => {
            const request = db
              .transaction('records')
              .objectStore('records')
              .getAll(IDBKeyRange.bound(owner + ':', owner + ':~'))
            request.onsuccess = () => resolve(request.result)
          })
          results.bytes = new TextEncoder().encode(JSON.stringify(data)).length
          results.heap = performance.memory.usedJSHeapSize
          results.disk = (await navigator.storage.estimate()).usageDetails?.indexedDB
          db.close()
          s.close()
          IDBDatabase.prototype.transaction = original
          window.fetch = real
          return results
        },
        { n, password: randomBytes(18).toString('hex') },
      )
      console.log(JSON.stringify(metrics))
    }
  } finally {
    await browser.close()
  }
})
