import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { operation } from '../src/library/contract.ts'
import { plan, undo, key } from '../src/library/domain.ts'
const op = (expectedRevision, command) => ({ operationId: randomUUID(), expectedRevision, command })
const save = { type: 'save', ids: [0, 10001] }
test('operation schema rejects unsafe revisions, unknown fields, duplicates and oversized commands', () => {
  for (const v of ['-1', '1.2', '01', 'NaN', '', null, 1, '9223372036854775808'])
    assert.equal(operation.safeParse(op(v, save)).success, false)
  assert.ok(operation.safeParse(op('9223372036854775807', save)).success)
  for (const ids of [
    [1, 1],
    [-1],
    [0.2],
    [Number.MAX_SAFE_INTEGER + 1],
    [],
    Array.from({ length: 1001 }, (_, i) => i),
  ])
    assert.equal(operation.safeParse(op('1', { ...save, ids })).success, false)
  assert.equal(operation.safeParse(op('1', { ...save, owner: randomUUID() })).success, false)
})
test('folder names match JS trim, lowercase and maxlength semantics', () => {
  const valid = (name) => operation.safeParse(op('0', { type: 'createFolder', name })).success
  for (const value of [
    '',
    '\ufeff\u2000',
    ' recent ',
    'sAvEd',
    'downloads',
    '\0',
    '\ud800',
    '⭐'.repeat(33),
    '🌙'.repeat(17),
  ])
    assert.equal(valid(value), false)
  for (const value of ['夜', 'Фотографии', '🌙'.repeat(16), ' x ']) assert.ok(valid(value))
})
const value = { rank: '1' }
const state = () => ({
  saved: new Map([
    [0, value],
    [1, value],
  ]),
  folders: new Map([
    ['a', { ...value, name: 'A' }],
    ['b', { ...value, name: 'B' }],
  ]),
  members: new Map([
    [
      'a',
      new Map([
        [0, value],
        [1, value],
      ]),
    ],
  ]),
  bookmarks: new Map(),
})
test('a later edit of either side of a move blocks both halves for that work only', () => {
  const s = state()
  const { inverse } = plan(s, { type: 'move', from: 'a', to: 'b', ids: [0, 1] }, 2n, 'unused')
  const result = undo(s, inverse, new Set([key({ kind: 'member', folderId: 'b', workId: 0 })]))
  assert.deepEqual(
    result.report.restored.map((r) => r.workId),
    [1, 1],
  )
  assert.deepEqual(
    result.report.skipped.map((r) => r.item.workId),
    [0, 0],
  )
})
test('unsave keeps unrelated memberships and records only affected ranks', () => {
  const { changes, inverse } = plan(state(), { type: 'unsave', ids: [0] }, 3n, 'unused')
  assert.deepEqual(
    changes.map((c) => key(c.item)),
    ['s:0', 'm:a:0'],
  )
  assert.deepEqual(
    inverse.map((p) => p.value.rank),
    ['1', '1'],
  )
})
test('no-op saves have no inverse and folder creation requires saved IDs', () => {
  assert.deepEqual(plan(state(), { type: 'save', ids: [0] }, 2n, 'unused'), {
    changes: [],
    inverse: [],
  })
  assert.throws(
    () => plan(state(), { type: 'createFolder', name: 'Other', ids: [2] }, 2n, 'new'),
    /NOT_SAVED/,
  )
})
