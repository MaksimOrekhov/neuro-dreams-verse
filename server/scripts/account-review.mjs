/* global window, IDBObjectStore */
import { fromApp, origin, stack } from './account-stack.mjs'
import { randomBytes, randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
const { chromium, expect } = fromApp('@playwright/test')
const shots = process.env.NDV_ACCOUNT_SHOTS
const click = (p, name) => p.getByRole('button', { name, exact: true }).click()
async function openAccount(p) {
  await p.locator('.viewer').click()
  await p.locator('.account').waitFor()
}
async function leaveAccount(p) {
  await p.keyboard.press('Escape')
  await expect(p.locator('.account')).toHaveCount(0)
}
const status = (p, name) =>
  expect(p.locator('.viewer')).toHaveAttribute('title', new RegExp(' · ' + name + '$'), {
    timeout: 10000,
  })
const ops = '**/library/operations'
const password = randomBytes(18).toString('hex')
async function bind(p) {
  await p.locator('.viewer').waitFor()
  await p.evaluate(async () => {
    window.viewer = (await import('/src/stores/library.ts')).useLibraryStore().viewer
  })
}
async function login(p, username, register = true) {
  await bind(p)
  await p.evaluate(
    async ({ username, password, register }) => {
      const body = { username, password }
      if (register) await window.viewer.change({ action: 'register', body })
      await window.viewer.change({ action: 'login', body })
    },
    { username, password, register },
  )
  await status(p, 'Synced')
}
const submit = (p, ...commands) =>
  p.evaluate((commands) => {
    window.viewer.sync.submit(commands)
  }, commands)
const read = (p) =>
  p.evaluate(async () => {
    const s = window.viewer.sync
    const { openJournal, records } = await import('/src/account/journal.ts')
    const db = await openJournal(),
      d = records(db, s.owner)
    try {
      return {
        owner: s.owner,
        base: s.base,
        data: window.viewer.data,
        cache: await d.read('cache'),
        log: await d.log(),
      }
    } finally {
      db.close()
    }
  })
async function reopen(p) {
  await p.route('**/me/library', (r) => r.fulfill({ status: 503 }))
  await p.reload()
  await status(p, 'Sync failed')
  await bind(p)
  const data = (await read(p)).data
  await p.unroute('**/me/library')
  await p.evaluate(() => window.viewer.retry())
  await status(p, 'Synced')
  return data
}
async function shot(p, label) {
  if (shots) await p.screenshot({ path: resolve(shots, label + '.png'), animations: 'disabled' })
}
async function verify(p, query, label) {
  await status(p, 'Synced')
  const { base, data, owner, cache, log } = await read(p)
  const api = await p.evaluate(async () => (await fetch('/api/v1/me/library')).json())
  const {
    rows: [db],
  } = await query(
    `select revision::text,
array(select work_id::int from saved_works where owner=$1 order by rank) saved,
array(select release_id from release_bookmarks where owner=$1 order by rank) bookmarks,
array(select jsonb_build_object('id',folder_id,'name',name,'ids',
 array(select work_id::int from folder_members m where owner=$1 and m.folder_id=f.folder_id order by rank))
 from library_folders f where owner=$1 order by rank) folders
from libraries where owner=$1`,
    [owner],
  )
  for (const value of [base, data, cache, db]) assert.deepEqual(value, api, label)
  assert.deepEqual(log.queue, [])
  assert.deepEqual(await reopen(p), api, label + ' offline reload')
  console.log('verified', label, api.revision)
}
async function matrix(p, query) {
  const folderId = randomUUID(),
    to = randomUUID(),
    releaseId = 'winter-watch',
    ids = [0]
  const apply = async (command, label = command.type) => {
    const ack = p.waitForResponse((r) => r.url().endsWith('/operations') && r.status() === 200)
    await submit(p, command)
    const response = await (await ack).json()
    await verify(p, query, label)
    return response
  }
  await apply({ type: 'unsave', ids })
  await apply({ type: 'save', ids })
  await apply({ type: 'bookmark', releaseId })
  await apply({ type: 'unbookmark', releaseId })
  await apply({ type: 'createFolder', folderId, name: 'Sky' })
  await apply({ type: 'renameFolder', folderId, name: 'Night' })
  await apply({ type: 'add', folderId, ids })
  await apply({ type: 'createFolder', folderId: to, name: 'Morning' })
  await apply({ type: 'move', from: folderId, to, ids })
  await apply({ type: 'remove', folderId: to, ids })
  const deleted = await apply({ type: 'deleteFolder', folderId })
  await apply({ type: 'undo', target: deleted.operationId })
  await apply({ type: 'unsave', ids })
  const bulk = await apply({ type: 'save', ids: [0, 10001] }, 'bulk save')
  await apply({ type: 'unsave', ids })
  const partial = await apply({ type: 'undo', target: bulk.operationId }, 'partial undo')
  assert.ok(partial.undo.skipped.length && partial.undo.restored.length)
  await p.evaluate(() => {
    const backup = { saved: [0, 10001], folders: [], bookmarks: [] }
    window.viewer.sync.submit([{ type: 'save', ids: backup.saved }], {
      backup,
      fingerprint: 'fixture',
    })
  })
  await verify(p, query, 'guest import')
  assert.equal((await read(p)).log.merged, 'fixture')
  await apply({ type: 'unsave', ids: [0, 10001] }, 'bulk unsave')
  const requests = []
  p.on('request', (r) => {
    if (r.url().endsWith('/operations')) requests.push(r.postDataJSON())
  })
  await p.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value, key) {
      if (String(key).endsWith(':cache')) {
        IDBObjectStore.prototype.put = put
        throw new DOMException('Full', 'QuotaExceededError')
      }
      return put.apply(this, arguments)
    }
  })
  await submit(p, { type: 'save', ids })
  await status(p, 'Sync failed')
  const failed = await read(p)
  assert.deepEqual(failed.cache.saved, [])
  assert.equal(failed.log.queue[0].operationId, requests[0].operationId)
  await openAccount(p)
  await shot(p, 'storage-error')
  await leaveAccount(p)
  await p.evaluate(
    async (revision) => {
      const res = await fetch('/api/v1/me/library/operations', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-NDV-Request': '1',
          'X-NDV-Owner': window.viewer.sync.owner,
        },
        body: JSON.stringify({
          operationId: crypto.randomUUID(),
          expectedRevision: revision,
          command: { type: 'save', ids: [10001] },
        }),
      })
      if (!res.ok) throw Error('Peer write failed')
    },
    String(Number(failed.cache.revision) + 1),
  )
  await p.reload()
  await bind(p)
  await verify(p, query, 'historical replay after transaction abort')
  assert.deepEqual(requests[0], requests[2])
  assert.deepEqual((await read(p)).data.saved, [0, 10001])
  await p.route(
    ops,
    async (r) => {
      await r.fetch()
      await r.fulfill({ status: 200, json: {} })
    },
    { times: 1 },
  )
  await submit(p, { type: 'unsave', ids })
  await status(p, 'Sync failed')
  await p.reload()
  await bind(p)
  await verify(p, query, 'malformed receipt after commit')
  assert.deepEqual(requests.at(-2), requests.at(-1))
  const pending = Promise.withResolvers()
  const release = Promise.withResolvers()
  await p.route(
    ops,
    async (route) => {
      if (route.request().postDataJSON().command.type === 'unsave') {
        pending.resolve()
        await release.promise
      }
      await route.continue()
    },
    { times: 2 },
  )
  await submit(p, { type: 'save', ids }, { type: 'unsave', ids: [10001] })
  await pending.promise
  const during = await read(p)
  assert.deepEqual(during.data.saved, [0])
  assert.deepEqual(during.cache.saved, [10001, 0])
  assert.equal(during.log.queue.length, 1)
  release.resolve()
  await verify(p, query, 'optimistic tail excluded')
  await p.route(ops, (r) => r.fulfill({ status: 429, headers: { 'Retry-After': '2' } }), {
    times: 1,
  })
  await submit(p, { type: 'save', ids: [10001] })
  await status(p, 'Sync failed')
  await p.waitForFunction(() => !window.viewer.sync.busy)
  const limited = await read(p)
  assert.ok(limited.log.queue[0].retryAt)
  await p.reload()
  await bind(p)
  await verify(p, query, 'rate limit across reload')
  assert.deepEqual(requests.at(-2), requests.at(-1))
  const previous = await read(p)
  await p.route(
    ops,
    async (r) => {
      const result = await r.fetch()
      const other = await p.context().newPage()
      await other.goto(origin + '/identity.html')
      await other.evaluate(async (owner) => {
        const { records, openJournal } = await import('/src/account/journal.ts')
        const res = await fetch('/api/v1/me/library/operations', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-NDV-Request': '1',
            'X-NDV-Owner': owner,
          },
          body: JSON.stringify({
            operationId: crypto.randomUUID(),
            expectedRevision: (await (await fetch('/api/v1/me/library')).json()).revision,
            command: { type: 'unsave', ids: [10001] },
          }),
        })
        if (!res.ok) throw Error('Peer save failed')
        const cache = await (await fetch('/api/v1/me/library')).json()
        const db = await openJournal()
        await navigator.locks.request('ndv-library-' + owner, () =>
          records(db, owner).write({ cache }),
        )
        db.close()
      }, previous.owner)
      await other.close()
      await r.fulfill({ response: result })
    },
    { times: 1 },
  )
  await submit(p, { type: 'unsave', ids })
  await verify(p, query, 'newer cache wins')
  assert.deepEqual((await read(p)).data.saved, [])
}
async function rejection(q) {
  await leaveAccount(q)
  await q.unroute(ops)
  const folderId = randomUUID()
  const create = { type: 'createFolder', name: 'Night', folderId }
  const add = { type: 'add', folderId, ids: [10001] }
  const rename = { type: 'renameFolder', folderId, name: 'Morning' }
  const reject = (r) => r.fulfill({ status: 400, json: {} })
  await q.route(ops, reject, { times: 1 })
  await submit(q, create, add, rename, { type: 'save', ids: [0] })
  await status(q, 'Action required')
  await q.reload()
  await bind(q)
  await status(q, 'Action required')
  await q.evaluate(() => window.viewer.change({ action: 'logout' }))
  await status(q, 'Guest')
  await login(q, 'review_other')
  assert.equal((await read(q)).log.queue.length, 0)
  await q.evaluate(() => window.viewer.change({ action: 'logout' }))
  await q.evaluate(
    (password) =>
      window.viewer.change({ action: 'login', body: { username: 'review_queue', password } }),
    password,
  )
  await status(q, 'Action required')
  await q.evaluate(() => window.dispatchEvent(new Event('online')))
  const other = await q.context().newPage()
  await other.goto(origin + '/#/favorites')
  await status(other, 'Action required')
  await openAccount(other)
  await click(other, 'Review changes')
  await shot(other, 'dependencies')
  await click(other, 'Discard 3 changes')
  await click(other.getByRole('dialog'), 'Cancel')
  await status(other, 'Action required')
  await click(other, 'Discard 3 changes')
  await click(other.getByRole('dialog'), 'Discard')
  await status(other, 'Synced')
  await status(q, 'Synced')
  const { data } = await read(q)
  assert.deepEqual(data.saved, [10001, 0])
  assert.deepEqual(data.folders, [])
  await other.close()
  await q.route(
    ops,
    (r) => (r.request().postDataJSON().command.type === 'createFolder' ? reject(r) : r.continue()),
    { times: 2 },
  )
  await submit(q, { type: 'bookmark', releaseId: 'winter-watch' }, create, add, rename)
  await status(q, 'Action required')
  const old = (await read(q)).log.queue[0]
  await openAccount(q)
  await click(q, 'Review changes')
  await q.getByLabel('New folder name').fill('Evening')
  const retry = q.waitForRequest((r) => r.url().endsWith('/operations'))
  await click(q, 'Edit and retry')
  assert.notEqual((await retry).postDataJSON().operationId, old.operationId)
  await status(q, 'Synced')
  assert.deepEqual((await read(q)).data.folders, [{ id: folderId, name: 'Morning', ids: [10001] }])
  await leaveAccount(q)
  await q.route(ops, reject, { times: 2 })
  await q.evaluate(
    () =>
      window.viewer.sync.submit(
        [
          { type: 'unbookmark', releaseId: 'winter-watch' },
          { type: 'undo', target: crypto.randomUUID() },
        ],
        {
          backup: { saved: [], folders: [], bookmarks: ['winter-watch'] },
          fingerprint: 'interrupted',
        },
      ) && true,
  )
  await status(q, 'Action required')
  await q.evaluate(() => window.viewer.sync.resolve(false))
  await status(q, 'Action required')
  const remaining = await read(q)
  assert.equal(remaining.log.queue[0].command.type, 'undo')
  assert.ok(!remaining.log.merged)
  await q.evaluate(() => window.viewer.sync.resolve(false))
  await status(q, 'Synced')
  console.log('rejections, session isolation, tabs, dependencies, edit, import and undo passed')
}
await stack(async ({ query }) => {
  const browser = await chromium.launch()
  try {
    const page = async () => {
      const p = await (
        await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })
      ).newPage()
      await p.goto(origin + '/#/wallpapers?sort=oldest')
      await status(p, 'Guest')
      return p
    }
    const p = await page()
    await login(p, 'review_cache')
    await p.locator('[data-save="0"]').click()
    await status(p, 'Synced')
    const first = await read(p)
    const api = await p.evaluate(async () => (await fetch('/api/v1/me/library')).json())
    const reopened = await reopen(p)
    console.log(
      'cache repro',
      JSON.stringify({
        api,
        memory: first.data,
        cache: first.cache,
        pending: first.log.queue.length,
        reopened,
      }),
    )
    const q = await page()
    await q.setViewportSize({ width: 320, height: 568 })
    await openAccount(q)
    await click(q, 'Create account')
    await shot(q, 'register-320-568')
    await leaveAccount(q)
    await q.setViewportSize({ width: 390, height: 844 })
    await login(q, 'review_queue')
    const posted = []
    await q.route(ops, (r) => {
      const body = r.request().postDataJSON()
      posted.push(body.operationId)
      return posted[0] === body.operationId ? r.fulfill({ status: 400, json: {} }) : r.continue()
    })
    await submit(q, { type: 'save', ids: [0] })
    await status(q, 'Sync failed|Action required')
    await submit(q, { type: 'save', ids: [10001] })
    await q.waitForFunction(() => window.viewer.sync.journal.queue.length === 2)
    for (let i = 0; i < 2; i++) {
      const done = q.waitForResponse((r) => r.url().endsWith('/me/library'))
      await q.evaluate(() => window.viewer.retry())
      await done
      await q.waitForFunction(() => !window.viewer.sync.busy)
    }
    const blocked = (await read(q)).log.queue
    console.log(
      '400 repro',
      JSON.stringify({
        first: posted.filter((id) => id === posted[0]).length,
        second: posted.filter((id) => id !== posted[0]).length,
        pending: blocked.length,
        state: blocked[0]?.state,
      }),
    )
    await openAccount(q)
    await shot(q, 'failed')
    if (blocked[0]?.reason) await click(q, 'Review changes')
    await shot(q, 'resolution')
    assert.deepEqual(first.cache, api)
    assert.deepEqual(first.data, api)
    assert.deepEqual(reopened, api)
    assert.equal(first.log.queue.length, 0)
    assert.equal(posted.length, 1)
    assert.equal(blocked[0].state, 'blocked')
    await click(q, 'Discard change')
    await click(q.getByRole('dialog'), 'Discard')
    await status(q, 'Synced')
    assert.deepEqual((await read(q)).data.saved, [10001])
    await rejection(q)
    await matrix(p, query)
    const x = await page()
    await openAccount(x)
    await x.getByLabel('Username').fill('a'.repeat(32))
    await x.locator('.account input').last().fill(password)
    await click(x, 'Show password')
    await click(x, 'Hide password')
    const gate = Promise.withResolvers()
    await x.route(
      '**/auth/login',
      async (route) => {
        await gate.promise
        await route.fulfill({ status: 401 })
      },
      { times: 1 },
    )
    await click(x.locator('.account'), 'Sign in')
    await x.getByText('Please wait…').waitFor()
    await shot(x, 'loading')
    gate.resolve()
    await x.locator('.account').getByText('Invalid credentials').waitFor()
    await shot(x, 'invalid')
    await leaveAccount(x)
    await login(x, 'a'.repeat(32))
    await openAccount(x)
    await shot(x, 'long-name')
    await leaveAccount(x)
    await x.evaluate(() => {
      const original = window.fetch
      window.fetch = (...args) => {
        if (String(args[0]).endsWith('/operations')) {
          window.fetch = original
          return Promise.reject(new DOMException('Timed out', 'TimeoutError'))
        }
        return original(...args)
      }
    })
    await submit(x, { type: 'save', ids: [0] })
    await status(x, 'Offline')
    const uncertain = await read(x)
    const replay = x.waitForRequest((r) => r.url().endsWith('/operations'))
    await x.evaluate(() => window.viewer.retry())
    assert.equal((await replay).postDataJSON().operationId, uncertain.log.queue[0].operationId)
    await verify(x, query, 'timeout')
    await x.route(ops, (route) => route.fulfill({ status: 401 }), { times: 1 })
    await submit(x, { type: 'unsave', ids: [0] })
    await status(x, 'Sync failed')
    await x.evaluate(() => window.viewer.retry())
    await verify(x, query, 'owner recheck')
  } finally {
    await browser.close()
  }
})
