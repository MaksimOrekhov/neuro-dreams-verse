import { hashes } from '../src/db/plan.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { assertReady, settings } from '../src/bootstrap.ts'

const env = {
  PGHOST: 'db',
  PGDATABASE: 'ndv',
  PGUSER: 'ndv',
  PGPORT: '5432',
  PGPASSWORD: 'fixture',
  NDV_MEDIA_ROOT: tmpdir(),
}
test('settings require explicit PostgreSQL credentials and a media root', () => {
  assert.equal(settings(env).database.port, 5432)
  for (const key of Object.keys(env)) {
    assert.throws(() => settings({ ...env, [key]: '' }), new RegExp(key))
  }
  assert.throws(() => settings({ ...env, PGPORT: '0' }), /PGPORT/)
  assert.throws(() => settings({ ...env, NDV_MEDIA_ROOT: './media' }), /absolute/)
})
test('readiness requires compatible storage', async () => {
  const result = (rows) => ({
    query: async (query) => ({
      rows: query.includes('ndv_migrations')
        ? hashes.map((hash, i) => ({ version: i + 1, hash }))
        : rows,
    }),
  })
  await assertReady(result([{ version: 1 }]), tmpdir())
  await assert.rejects(assertReady(result([]), tmpdir()), /Incompatible/)
  await assert.rejects(assertReady(result([{ version: 2 }]), tmpdir()), /Incompatible/)
  await assert.rejects(assertReady(result([{ version: 1 }]), import.meta.filename), /directory/)
})

test('reject invalid binds and non-decimal ports before listening', () => {
  assert.equal(settings(env).origin, 'http://127.0.0.1:5173')
  assert.equal(settings({ ...env, NDV_WEB_PORT: '80' }).origin, 'http://127.0.0.1')
  for (const [key, value] of [
    ['NDV_BIND', 'external'],
    ['PGPORT', '0x1538'],
    ['NDV_WEB_PORT', '65536'],
    ['NDV_WEB_PORT', '1e3'],
  ]) {
    assert.throws(() => settings({ ...env, [key]: value }), new RegExp(key))
  }
})
