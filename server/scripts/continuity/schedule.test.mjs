import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { claim, reclaim } from '../backup/work.mjs'
import { exists, id } from '../backup/vault.mjs'
import { inCaptureWindow } from './cycle.mjs'
import { room } from './store.mjs'
import { evaluate } from './incidents.mjs'

test('local timer has no network or pin dependency and late send cannot preempt capture or weekly', async () => {
  const unit = (name) =>
    readFile(new URL('../../../production/continuity/ndv-' + name, import.meta.url), 'utf8')
  const local = await unit('cycle.service')
  assert.doesNotMatch(local, /ndv-receipts|RequiresMountsFor|network-online|ndv-send/)
  assert.match(local, /bridge\.mjs local/)
  assert.match(local, /StartLimitBurst=4/)
  const send = await unit('send.service')
  for (const field of ['RequiresMountsFor', 'AssertPathIsMountPoint'])
    assert.ok(send.includes(field + '=/mnt/ndv-receipts'))
  assert.match(send, /TimeoutStartSec=25min/)
  assert.match(send, /After=.*ndv-cycle.service/)
  assert.match(await unit('cycle.timer'), /02:15:00 UTC/)
  assert.match(await unit('send.timer'), /02:45:00 UTC/)
  for (const [clock, blocked] of [
    ['01:45', false],
    ['01:48', true],
    ['02:14', true],
    ['02:44', true],
    ['02:45', false],
    ['04:15', true],
    ['06:00', false],
  ])
    assert.equal(inCaptureWindow(new Date('2026-12-27T' + clock + ':00Z')), blocked)
})

test('temporary transfer or readback must leave 512 MiB available', async () => {
  const bytes = 128 * 1024 ** 2
  await assert.rejects(
    room('tmp', bytes, async () => bytes + 512 * 1024 ** 2),
    /space/,
  )
  await room('tmp', bytes, async () => bytes + 512 * 1024 ** 2 + 1)
})

test('owned crash scratch is reclaimed without touching an unclaimed directory', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ndv-stage-'))
  try {
    const other = join(root, '.partial-' + id())
    await mkdir(other)
    for (const [kind, name] of [
      ['capture', '.partial-' + id()],
      ['delivery', '.transfer-xYz123'],
    ]) {
      const dir = join(root, name)
      await mkdir(dir)
      await claim(root, kind, dir)
      await reclaim(root, kind)
      assert.ok(!(await exists(dir)))
      assert.ok(await exists(other))
    }
  } finally {
    await rm(root, { recursive: true })
  }
})

test('new local success does not resolve a transfer or mount incident', () => {
  const at = Date.now(),
    date = new Date(at).toISOString()
  const healthy = { local: date, external: date, drill: date }
  const incidents = evaluate({ at, failed: ['send'] }, [], healthy)
  assert.deepEqual(Object.keys(incidents), ['External transfer'])
  assert.deepEqual(
    evaluate({ at }, [], { ...healthy, failed: true, transferError: 'offline' }),
    incidents,
  )
  assert.deepEqual(evaluate({ at }, [], healthy), {})
})
