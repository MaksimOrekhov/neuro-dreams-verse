import { test } from 'node:test'
import assert from 'node:assert/strict'
import { selectDeck } from '../src/moonlight/deckSelection.ts'

const range = (n) => Array.from({ length: n }, (_, i) => i + 1)
const day = Date.parse('2026-12-28T00:00:00Z') / 86400000
for (const n of [0, 1, 7, 12, 24, 1000])
  test('Unique deck for ' + n + ' works', () => {
    const ids = range(n)
    const deck = selectDeck([...ids, ...ids], [], [], day)
    assert.equal(new Set(deck).size, Math.min(n, 12))
    assert.equal(deck.length, new Set(deck).size)
    if (n <= 12) assert.deepEqual(deck, ids)
  })
test('Editorial priority, overlapping releases, UTC rotation and immediate publication', () => {
  const releases = [
    [1, 2, 3, 4, 5],
    [2, 6, 7],
    [6, 8, 9],
    [42, 10, 11],
    [12, 13],
  ].map((members) => ({ members }))
  const pick = (d) => selectDeck(range(24), releases, [5, 2, 6], d)
  const deck = pick(day)
  assert.deepEqual(deck.slice(0, 8), [2, 5, 1, 3, 6, 8, 10, 12])
  assert.deepEqual(deck, pick(day))
  assert.notDeepEqual(new Set(deck.slice(8)), new Set(pick(day + 1).slice(8)))
  releases.unshift({ members: [21, 22, 23, 24] })
  assert.deepEqual(pick(day).slice(0, 4), [21, 22, 23, 24])
})
test('Round robin repeats and fills short releases even with just one alternative', () => {
  const groups = [{ members: [1] }, { members: [1, 2, 3, 4, 5] }, { members: [6] }]
  const pick = (d) => selectDeck(range(13), groups, [], d)
  assert.deepEqual(pick(day).slice(0, 5), [1, 2, 6, 3, 4])
  assert.equal(new Set(pick(day)).size, 12)
  assert.notDeepEqual(new Set(pick(day)), new Set(pick(day + 1)))
})
