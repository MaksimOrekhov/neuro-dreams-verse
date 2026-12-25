import { test } from 'node:test'
import assert from 'node:assert/strict'
import { affected, enqueue, replaceHead } from '../src/account/journal.ts'
import { syncTime } from '../src/account/time.ts'
import {
  classify,
  delay,
  receiptValid,
  snapshotValid,
  conflictValid,
} from '../src/account/outcome.ts'
for (const [status, kind] of [
  [400, 'INVALID'],
  [401, 'recheck'],
  [403, 'DENIED'],
  [404, 'MISSING'],
  [409, 'conflict'],
  [413, 'LARGE'],
  [415, 'FORMAT'],
  [422, 'INVALID'],
  [429, 'limited'],
  [500, 'unknown'],
  [503, 'unknown'],
  [200, 'receipt'],
]) {
  test('Library POST ' + status + ' maps to ' + kind, () => {
    assert.equal(classify(status, true), kind)
    assert.equal(
      classify(status, false),
      status === 200 ? 'library' : status === 401 || status === 429 ? kind : 'unavailable',
    )
  })
}
test('Retry-After supports seconds and HTTP dates', () => {
  assert.equal(delay('17'), 17000)
  assert.equal(delay(new Date(30000).toUTCString(), 10000), 20000)
  assert.equal(delay('bad'), 0)
  assert.equal(delay(null), 0)
})
test('unverified responses cannot complete or replace a command', () => {
  const item = {
    operationId: 'id',
    expectedRevision: '10000000000000001',
    command: { type: 'save', ids: [1] },
  }
  const ack = { operationId: 'id', changed: true, revision: '10000000000000002' }
  assert.ok(receiptValid(ack, item))
  for (const bad of [
    null,
    {},
    { ...ack, operationId: 'other' },
    { ...ack, changed: false },
    { ...ack, revision: '1' },
  ])
    assert.ok(!receiptValid(bad, item))
  assert.ok(!conflictValid({ reason: 'constructor', currentRevision: '0' }))
  assert.ok(!snapshotValid({ revision: '0', saved: [1, 1], folders: [], bookmarks: [] }))
  assert.ok(!snapshotValid({ revision: '0', saved: [], folders: [null], bookmarks: [] }))
})
test('dependency review follows folder and undo links but skips unrelated sequence edges', () => {
  const d = { owner: 'test', queue: [], aliases: {} }
  const [head] = enqueue(
    d,
    [
      { type: 'save', ids: [0] },
      { type: 'createFolder', folderId: 'f', ids: [0], name: 'Sky' },
      { type: 'move', from: 'f', to: 'g', ids: [2] },
      { type: 'renameFolder', folderId: 'f', name: 'Blue' },
      { type: 'save', ids: [3] },
    ],
    '0',
  )
  enqueue(d, [{ type: 'undo', target: head.operationId }], '0')
  assert.deepEqual(
    affected(d.queue).map((e) => e.command.type),
    ['save', 'createFolder', 'move', 'renameFolder', 'undo'],
  )
  replaceHead(d, '1', head.command)
  assert.notEqual(d.queue[0].operationId, head.operationId)
  assert.equal(d.queue.at(-1).command.target, d.queue[0].operationId)
  assert.equal(d.queue[1].after, d.queue[0].operationId)
})
const now = new Date(2026, 11, 25, 13, 30).getTime()
for (const [minutes, label] of [
  [-1, 'Just now'],
  [0, 'Just now'],
  [1, '1 minute ago'],
  [5, '5 minutes ago'],
  [60, '1 hour ago'],
  [180, '3 hours ago'],
  [1440, 'Yesterday'],
  [4320, '3 days ago'],
  [10080, 'Dec 18, 2026'],
]) {
  test('sync time ' + minutes + ' minutes', () => {
    const result = syncTime(now - minutes * 60000, now)
    assert.equal(result.label, label)
    assert.match(result.full, /2026/)
  })
}
test('clock changes and invalid sync times', () => {
  for (const value of [undefined, 0, -1, NaN, Infinity, now + 3600000])
    assert.equal(syncTime(value, now), undefined)
  assert.equal(
    syncTime(new Date(2026, 2, 7, 23, 55).getTime(), new Date(2026, 2, 8, 0, 5).getTime()).label,
    'Yesterday',
  )
})
