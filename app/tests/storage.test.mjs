import test from 'node:test'
import assert from 'node:assert/strict'
import { nextTick } from 'vue'
import { useLibraryStorage } from '../src/storage.ts'
import { matchingRequests } from '../src/library.ts'

function fixture(values = {}) {
  const entries = new Map(Object.entries(values))
  const writes = []
  const storage = {
    getItem: key => entries.get(key) ?? null,
    setItem(key, value) {
      writes.push(key)
      entries.set(key, value)
    }
  }
  return { entries, writes, storage, open: () => useLibraryStorage(() => storage) }
}

const folder = { id: 'keep-this-link', name: 'Moon 🌙', ids: [0, 6] }
const request = { id: 0, format: 'JPG', width: 285, height: 617, time: 123456789 }

test('legacy migration keeps zero, order, folder links, preferences and unrelated keys', () => {
  const f = fixture({
    'ndv.saved': '[6,0]',
    'ndv.folders': JSON.stringify([folder]),
    'ndv.collections': '["Gothic","Nature"]',
    'ndv.recent': '[0,1]',
    'ndv.requests': JSON.stringify([request, request]),
    'ndv.dense': 'true',
    'ndv.compact': 'false',
    'ndv.future': 'untouched',
    other: 'untouched'
  })
  const state = f.open()
  assert.deepEqual(state.saved.value, [6, 0])
  assert.deepEqual(state.folders.value, [folder])
  assert.deepEqual(state.collections.value, ['Gothic', 'Nature'])
  assert.deepEqual(state.recent.value, [0, 1])
  assert.deepEqual(state.requests.value, [request, request])
  assert.equal(state.dense.value, true)
  assert.equal(state.compact.value, false)
  assert.equal(f.entries.get('ndv.version'), '1')
  f.open()
  assert.deepEqual(f.writes, ['ndv.version'])
})

test('wrong shapes and invalid JSON are quarantined once, preserving previous backups', async () => {
  const f = fixture({
    'ndv.saved': '{}', 'ndv.folders': '{}', 'ndv.recent': '[',
    'ndv.recovery.saved.0': 'previous'
  })
  const state = f.open()
  assert.deepEqual(state.saved.value, [])
  assert.deepEqual(state.folders.value, [])
  assert.equal(state.recovered.value, true)
  assert.equal(f.entries.get('ndv.recovery.saved.0'), 'previous')
  assert.equal(f.entries.get('ndv.recovery.saved.1'), '{}')
  assert.equal(f.entries.get('ndv.recovery.folders.0'), '{}')
  assert.equal(f.entries.get('ndv.recovery.recent.0'), '[')
  const count = f.writes.length
  f.open()
  assert.equal(f.writes.length, count)
  state.saved.value = [0]
  await nextTick()
  assert.deepEqual(f.open().saved.value, [0])
})

test('valid folder members recover favorites from a broken saved list', () => {
  const f = fixture({ 'ndv.saved': '{', 'ndv.folders': JSON.stringify([folder]) })
  assert.deepEqual(f.open().saved.value, [0, 6])
  assert.deepEqual(f.open().folders.value, [folder])
})

test('mixed arrays preserve valid data and exclude duplicate, reserved and unknown entries', () => {
  const f = fixture({
    'ndv.saved': '[0,0,"6",6,999,null,-1]',
    'ndv.folders': JSON.stringify([
      null, { ...folder, ids: [0, 2, 6, 0, 88] }, folder,
      { ...folder, id: 'recent', name: 'Reserved' }, { ...folder, name: ' ' }
    ]),
    'ndv.collections': '["Nature",null,"Nature","Other"]',
    'ndv.recent': '[0,0,2,88]',
    'ndv.requests': JSON.stringify([null, request, ...[
      { id: 88 }, { width: 0 }, { height: 1.5 }, { format: 'PNG' }, { time: 1e20 }
    ].map(fields => ({ ...request, ...fields }))]),
    'ndv.compact': '"false"', 'ndv.dense': '1'
  })
  const state = f.open()
  assert.deepEqual(state.saved.value, [0, 6])
  assert.deepEqual(state.folders.value, [folder])
  assert.deepEqual(state.recent.value, [0, 2])
  assert.deepEqual(state.collections.value, ['Nature'])
  assert.deepEqual(state.requests.value, [request])
  assert.equal(state.dense.value, false)
  assert.equal(state.compact.value, false)
  assert.equal(f.entries.get('ndv.recovery.dense.0'), '1')
})

test('unknown versions and envelopes block writes, including later changes', async () => {
  for (const values of [
    { 'ndv.version': '2' }, { 'ndv.version': 'broken' },
    { 'ndv.saved': '{"version":5,"items":[0]}' }
  ]) {
    const f = fixture(values)
    const state = f.open()
    state.saved.value = [1]
    await nextTick()
    assert.equal(state.temporary.value, true)
    assert.deepEqual(f.writes, [])
    assert.deepEqual(state.saved.value, [1])
  }
})

test('denied access, read errors and full storage leave working session state', async () => {
  const fail = () => { throw new DOMException('Denied', 'SecurityError') }
  for (const access of [fail, () => ({ getItem: fail })]) {
    const state = useLibraryStorage(access)
    state.saved.value = [0]
    await nextTick()
    assert.equal(state.temporary.value, true)
    assert.deepEqual(state.saved.value, [0])
  }
  const f = fixture({ 'ndv.saved': '[0]', 'ndv.version': '1' })
  const state = f.open()
  let attempts = 0
  f.storage.setItem = () => {
    attempts++
    throw new DOMException('Full', 'QuotaExceededError')
  }
  state.saved.value = [0, 6]
  await nextTick()
  state.folders.value = [folder]
  await nextTick()
  state.load()
  assert.equal(attempts, 1)
  assert.equal(state.temporary.value, true)
  assert.deepEqual(state.folders.value, [folder])
  assert.equal(f.entries.get('ndv.saved'), '[0]')
})

test('failed quarantine never replaces the damaged original', () => {
  const f = fixture({ 'ndv.saved': '[0,null]' })
  f.storage.setItem = () => { throw new Error('full') }
  const state = f.open()
  assert.equal(state.temporary.value, true)
  assert.deepEqual(state.saved.value, [0])
  assert.equal(f.entries.get('ndv.saved'), '[0,null]')
})

test('a concurrent newer writer is protected even before its storage event', async () => {
  const f = fixture({ 'ndv.version': '1' })
  const state = f.open()
  f.entries.set('ndv.version', '2')
  state.saved.value = [0]
  await nextTick()
  assert.equal(state.temporary.value, true)
  assert.deepEqual(f.writes, [])
})

test('downloads retain repeated Moonveil requests in search order and exclude missing works', () => {
  const history = [request, { ...request, id: 1 }, { ...request, time: 1 }]
  assert.deepEqual(matchingRequests(history, [{ id: 0 }]), [history[0], history[2]])
  assert.deepEqual(matchingRequests(history, []), [])
})
