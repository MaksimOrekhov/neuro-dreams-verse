import test from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { settings } from '../src/bootstrap.ts'
import { credentials } from '../src/identity/contract.ts'
import { Budget, Passwords } from '../src/identity/passwords.ts'
import { setSession, sessionKey } from '../src/identity/identity.module.ts'

test('identity disabled by default and public configuration rejected', () => {
  const env = {
    PGHOST: 'localhost',
    PGPORT: '5432',
    PGPASSWORD: 'test',
    PGUSER: 'test',
    PGDATABASE: 'test',
    NDV_MEDIA_ROOT: resolve('.'),
  }
  assert.equal(settings(env).identity, false)
  const opted = { ...env, NDV_IDENTITY: 'loopback' }
  assert.equal(settings(opted).identity, true)
  for (const change of [
    { NDV_BIND: '0.0.0.0' },
    { NODE_ENV: 'production' },
    { NDV_IDENTITY: 'public' },
    { NDV_WEB_PROTOCOL: 'ftp' },
  ]) {
    assert.throws(() => settings({ ...opted, ...change }), /Invalid NDV_/)
  }
})
test('bounded credentials reject invalid, oversized and lossy values', () => {
  const valid = { username: 'Example_123', password: ' '.repeat(15) }
  assert.ok(credentials.safeParse(valid).success)
  for (const password of [
    'x'.repeat(14),
    'a'.repeat(129),
    'あ'.repeat(100),
    'a'.repeat(16) + '\0',
    'a'.repeat(15) + '\ud800',
  ])
    assert.ok(!credentials.safeParse({ ...valid, password }).success)
  for (const username of ['a', 'user@example.org', 'Ａlice', 'x'.repeat(33)])
    assert.ok(!credentials.safeParse({ ...valid, username }).success)
})
test('HTTPS uses strict host-only secure cookies on issue and clear', () => {
  const token = 'z'.repeat(43)
  for (const value of [token, undefined]) {
    setSession(
      {
        cookie(name, body, options) {
          assert.equal(name, '__Host-ndv_viewer')
          assert.equal(body, value ?? '')
          assert.deepEqual(options, {
            httpOnly: true,
            sameSite: 'strict',
            secure: true,
            path: '/',
            ...(value ? { maxAge: 43200000 } : { expires: new Date(1) }),
          })
        },
      },
      true,
      value,
    )
  }
  assert.equal(sessionKey('ndv_viewer=' + token, true), undefined)
})
test('fixed window rolls over and bounded Argon2 slots are reusable', async () => {
  const budget = new Budget(1)
  budget.take(0)
  assert.throws(
    () => budget.take(59999),
    (e) => e.getStatus() === 429,
  )
  budget.take(60000)
  const passwords = await Passwords.create()
  const first = passwords.encode('one'),
    second = passwords.encode('one')
  await assert.rejects(passwords.encode('third'), (e) => e.getStatus() === 429)
  const [a, b] = await Promise.all([first, second])
  assert.ok(a !== b && a.startsWith('$argon2id$v=19$m=19456,t=2,p=1$'))
  assert.ok(await passwords.check('one', a))
  assert.equal(await passwords.check('one'), false)
})
