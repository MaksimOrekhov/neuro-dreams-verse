import test from 'node:test'
import assert from 'node:assert/strict'
import { assign, removeSaved, scopedIds, record } from '../src/library.ts'
test('last removal clears memberships without mutating undo state', () => {
  const folders = [
    { id: 'one', name: 'A', ids: [5] },
    { id: 'two', name: 'B', ids: [5] },
  ]
  const next = removeSaved([5], folders, [5])
  assert.deepEqual(next.saved, [])
  assert.deepEqual(
    next.folders.map((f) => f.ids),
    [[], []],
  )
  assert.deepEqual(folders[0].ids, [5])
})
test('folder membership is unique and keeps save order across reload', () => {
  const ids = assign([4], [1, 4, 2])
  const folders = JSON.parse(JSON.stringify([{ id: 'a', name: 'A', ids }]))
  assert.deepEqual(ids, [4, 1, 2])
  assert.deepEqual(scopedIds('a', [2, 3, 4, 1], [], [], folders), [2, 4, 1])
})
test('request log preserves repeats and actual dimensions, caps at 100 and excludes crop coordinates', () => {
  let h = []
  for (let i = 0; i < 101; i++) h = record(h, i % 2, 'JPG', { width: 285, height: 617, x: 1 })
  assert.equal(h.length, 100)
  assert.equal(h[0].width, 285)
  assert.equal('x' in h[0], false)
  assert.deepEqual(scopedIds('downloads', [], [], h, []), [1, 0])
})
