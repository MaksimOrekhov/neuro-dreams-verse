import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { disposable } from '../disposable.mjs'
import { identity } from '../identity-http.mjs'
import { digest } from '../../src/identity/service.ts'
const alice = { username: 'Alice', password: randomBytes(20).toString('hex') }
const bob = { username: 'bob', password: randomBytes(20).toString('hex') }
const login = 'auth/login',
  register = 'auth/register',
  logout = 'auth/logout',
  all = 'auth/logout-all'
const setup = (run) =>
  disposable(async ({ upgrade, runtime, pool }) => {
    await upgrade()
    await identity(runtime, (ctx) => run({ ...ctx, pool, upgrade, runtime }))
  })
test('identity requires loopback host, origin, CSRF header and bounded JSON', () =>
  setup(async ({ expect }) => {
    for (const headers of [
      { origin: 'null' },
      { origin: '' },
      { host: 'example.org' },
      { 'sec-fetch-site': 'same-site' },
      { 'x-ndv-request': '' },
    ])
      await expect(403, register, alice, undefined, headers)
    await expect(415, login, alice, undefined, { 'content-type': 'text/plain' })
    await expect(413, login, { ...alice, password: 'x'.repeat(2048) })
    await expect(400, login, { ...alice, role: 'author' })
    await expect(400, login + '?q=x', alice)
    await expect(400, logout, { userId: 'other' })
    await expect(400, 'me', undefined, 'ndv_viewer=x; ndv_viewer=y')
    await expect(401, all, {})
    await expect(204, logout, {})
  }))
test('duplicates, bad credentials, digest storage, fixation, rotation, expiry and sanitized logs', () =>
  setup(async ({ expect, pool, events }) => {
    for (const input of [alice, { ...bob, username: 'ALICE' }]) {
      const r = await expect(202, register, input)
      assert.equal(r.data, '')
      assert.equal(r.set, undefined)
    }
    for (const input of [bob, { ...alice, password: bob.password }]) {
      const r = await expect(401, login, input)
      const { code, fields, retryable } = JSON.parse(r.data)
      assert.deepEqual(
        { code, fields, retryable },
        { code: 'UNAUTHENTICATED', fields: [], retryable: false },
      )
      assert.equal(r.set, undefined)
    }
    const fixed = 'ndv_viewer=' + 'a'.repeat(43)
    const first = await expect(200, login, alice, fixed)
    assert.ok(first.cookie !== fixed)
    assert.deepEqual(JSON.parse(first.data), { username: 'alice' })
    assert.match(first.set, /Max-Age=43200; Path=\/api\/v1; .*HttpOnly; SameSite=Strict/)
    const token = first.cookie.split('=')[1]
    const { rows } = await pool.query(
      'select digest,password_hash from sessions join login_identities using(user_id)',
    )
    assert.equal(rows.length, 1)
    assert.ok(rows[0].digest === digest(token))
    assert.ok(rows[0].password_hash.startsWith('$argon2id$'))
    const second = await expect(200, login, alice, first.cookie)
    await expect(401, 'me', undefined, first.cookie)
    assert.equal((await expect(200, 'me', undefined, second.cookie)).data, first.data)
    await pool.query(
      "update sessions set created_at=now()-interval '2 hours',expires_at=now()-interval '1 hour'",
    )
    await expect(401, 'me', undefined, second.cookie)
    assert.ok(events.length >= 8)
    for (const secret of [
      alice.password,
      bob.password,
      'Alice',
      token,
      first.cookie,
      second.cookie,
      rows[0].password_hash,
    ])
      assert.ok(!JSON.stringify(events).includes(secret))
  }))
test('switch and revoke independently across accounts and devices', () =>
  setup(async ({ expect }) => {
    for (const user of [alice, bob]) await expect(202, register, user)
    const sign = async (user, old) => (await expect(200, login, user, old)).cookie
    const a = await sign(alice),
      a2 = await sign(alice),
      a3 = await sign(alice)
    const b = await sign(bob, a)
    await expect(401, 'me', undefined, a)
    await expect(204, all, {}, a2)
    for (const key of [a2, a3]) await expect(401, 'me', undefined, key)
    assert.deepEqual(JSON.parse((await expect(200, 'me', undefined, b)).data), { username: 'bob' })
    assert.match(
      (await expect(204, logout, {}, b)).set,
      /^ndv_viewer=; Path=\/api\/v1; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Strict$/,
    )
    await expect(401, 'me', undefined, b)
  }))
test('revocation beats a login already verifying credentials', () =>
  setup(async ({ expect, app, pool }) => {
    const passwords = app.get(Symbol.for('ndv.passwords'))
    const check = passwords.check.bind(passwords)
    await Promise.all([expect(202, register, alice), expect(202, register, alice)])
    assert.equal((await pool.query('select * from users')).rowCount, 1)
    for (const path of [logout, all]) {
      const { cookie } = await expect(200, login, alice)
      const verified = Promise.withResolvers(),
        resume = Promise.withResolvers()
      passwords.check = async (...args) => {
        const ok = await check(...args)
        verified.resolve()
        await resume.promise
        return ok
      }
      const pending = expect(401, login, alice, path === logout ? cookie : undefined)
      await verified.promise
      try {
        await expect(204, path, {}, cookie)
      } finally {
        resume.resolve()
        passwords.check = check
      }
      assert.equal((await pending).set, undefined)
      assert.equal((await pool.query('select * from sessions')).rowCount, 0)
    }
  }))
test('failed database reads and logout preserve cookie and work after recovery', () =>
  setup(async ({ expect, pool, runtime }) => {
    await expect(202, register, alice)
    const { cookie } = await expect(200, login, alice)
    const user = runtime.database.user
    await pool.query('alter role ' + user + ' nologin')
    await pool.query('select pg_terminate_backend(pid) from pg_stat_activity where usename=$1', [
      user,
    ])
    try {
      await expect(503, 'me', undefined, cookie)
      assert.equal((await expect(503, logout, {}, cookie)).set, undefined)
    } finally {
      await pool.query('alter role ' + user + ' login')
    }
    await expect(200, 'me', undefined, cookie)
    await expect(204, logout, {}, cookie)
  }))
test('identity permissions reject even overlapping PUBLIC grants', () =>
  setup(async ({ pool, upgrade }) => {
    await pool.query('grant select(password_hash) on login_identities to public')
    await assert.rejects(upgrade(), /Unexpected runtime privileges/)
  }))
test('failed sign-ins exhaust a shared budget without preventing logout', () =>
  setup(async ({ expect }) => {
    for (let i = 0; i < 20; i++) await expect(401, login, bob)
    await expect(429, register, alice)
    await expect(204, logout, {})
  }))
