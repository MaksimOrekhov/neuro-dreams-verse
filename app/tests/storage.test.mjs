import test from 'node:test'
import assert from 'node:assert/strict'
import { nextTick } from 'vue'
import { useLibraryStorage } from '../src/storage.ts'
import { useLibraryActions } from '../src/libraryActions.ts'
import { matchingRequests } from '../src/library.ts'

function fixture(values = {}) {
  const entries = new Map(Object.entries(values))
  const writes = []
  const storage = {
    getItem: (key) => entries.get(key) ?? null,
    setItem(key, value) {
      writes.push(key)
      entries.set(key, value)
    },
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
    other: 'untouched',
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
    'ndv.saved': '{}',
    'ndv.folders': '{}',
    'ndv.recent': '[',
    'ndv.recovery.saved.0': 'previous',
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

test('mixed arrays preserve valid data and exclude duplicate, reserved and malformed entries while retaining unavailable references', () => {
  const f = fixture({
    'ndv.saved': '[0,0,"6",6,999,null,-1]',
    'ndv.folders': JSON.stringify([
      null,
      { ...folder, ids: [0, 2, 6, 0, 88] },
      folder,
      { ...folder, id: 'recent', name: 'Reserved' },
      { ...folder, name: ' ' },
    ]),
    'ndv.collections': '["Nature",null,"Nature","Other","All","bad id"]',
    'ndv.recent': '[0,0,2,88]',
    'ndv.requests': JSON.stringify([
      null,
      request,
      ...[{ id: 88 }, { width: 0 }, { height: 1.5 }, { format: 'PNG' }, { time: 1e20 }].map(
        (fields) => ({ ...request, ...fields }),
      ),
    ]),
    'ndv.compact': '"false"',
    'ndv.dense': '1',
  })
  const state = f.open()
  assert.deepEqual(state.saved.value, [0, 6, 999])
  assert.deepEqual(state.folders.value, [folder])
  assert.deepEqual(state.recent.value, [0, 2, 88])
  assert.deepEqual(state.collections.value, ['Nature', 'Other'])
  assert.deepEqual(state.requests.value, [request, { ...request, id: 88 }])
  assert.equal(state.dense.value, false)
  assert.equal(state.compact.value, false)
  assert.equal(f.entries.get('ndv.recovery.dense.0'), '1')
})

test('unknown versions and envelopes block writes, including later changes', async () => {
  for (const values of [
    { 'ndv.version': '2' },
    { 'ndv.version': 'broken' },
    { 'ndv.saved': '{"version":5,"items":[0]}' },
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
  const fail = () => {
    throw new DOMException('Denied', 'SecurityError')
  }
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
  f.storage.setItem = () => {
    throw new Error('full')
  }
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

// Both tabs use the production actions and independent reactive state. load() simulates
// a delivered storage event. Some cases intentionally delay it until Undo is invoked.
function twoTabs(initial) {
  const values = Object.entries(initial).map(([field, value]) => [
    'ndv.' + field,
    JSON.stringify(value),
  ])
  const shared = fixture(Object.fromEntries(values))
  function tab() {
    const state = shared.open()
    return { ...state, actions: useLibraryActions(state) }
  }
  const a = tab()
  const b = tab()
  async function sync(target) {
    await nextTick()
    target.load()
    await nextTick()
    assert.equal(a.temporary.value || b.temporary.value, false)
  }
  return { a, b, sync }
}

test('Undo removal restores only missing favorites and memberships in surviving folders', async () => {
  const other = { id: 'other', name: 'Other', ids: [0] }
  const { a, b, sync } = twoTabs({ saved: [0, 1, 6, 2], folders: [folder, other] })
  const undo = a.actions.remove([0, 6])
  await sync(b)
  b.actions.remove([2])
  b.actions.save(3)
  b.actions.edit({ kind: 'delete', id: other.id })
  b.actions.edit({ kind: 'add', id: folder.id, ids: [3] })
  b.actions.edit({ kind: 'create', folder: { id: 'new', name: 'New', ids: [1] } })
  await sync(a)
  assert.equal(undo(), 'partial')
  await sync(b)
  assert.deepEqual(b.saved.value, [0, 1, 6, 3])
  assert.deepEqual(b.folders.value, [
    { ...folder, ids: [0, 6, 3] },
    { id: 'new', name: 'New', ids: [1] },
  ])
})

test('Undo respects a re-saved favorite and its new folder choices before storage events arrive', async () => {
  const { a, b, sync } = twoTabs({ saved: [0, 6], folders: [folder] })
  const undo = a.actions.remove([0])
  await sync(b)
  b.actions.save(3)
  b.actions.save(0)
  await nextTick()
  assert.equal(undo(), 'skipped')
  await sync(b)
  assert.deepEqual(b.saved.value, [6, 3, 0])
  assert.deepEqual(b.folders.value[0].ids, [6])
})

test('Undo save preserves another tab’s new favorites and dependent folder assignments', async () => {
  const { a, b, sync } = twoTabs({ saved: [0, 6], folders: [folder] })
  const undo = a.actions.save(1)
  await sync(b)
  b.actions.save(2)
  await sync(a)
  assert.equal(undo(), 'applied')
  await sync(b)
  assert.deepEqual(b.saved.value, [0, 6, 2])
  const undoAgain = a.actions.save(1)
  await sync(b)
  b.actions.edit({ kind: 'add', id: folder.id, ids: [1] })
  await sync(a)
  assert.equal(undoAgain(), 'skipped')
  await sync(b)
  assert.deepEqual(b.saved.value, [0, 6, 2, 1])
  assert.deepEqual(b.folders.value[0].ids, [0, 6, 1])
})

test('Undo filing removes only the newly added members, including with a delayed event', async () => {
  const { a, b, sync } = twoTabs({ saved: [0, 6, 1, 2], folders: [folder] })
  const undo = a.actions.edit({ kind: 'add', id: folder.id, ids: [0, 1] })
  await sync(b)
  b.actions.edit({ kind: 'remove', id: folder.id, ids: [6] })
  b.actions.edit({ kind: 'add', id: folder.id, ids: [2] })
  await nextTick()
  undo()
  await sync(b)
  assert.deepEqual(b.folders.value[0].ids, [0, 2])
})

test('Undo unfiling skips unsaved works and deleted folders', async () => {
  const { a, b, sync } = twoTabs({ saved: [0, 6, 1], folders: [folder] })
  const undo = a.actions.edit({ kind: 'remove', id: folder.id, ids: [0, 6] })
  await sync(b)
  b.actions.remove([6])
  b.actions.edit({ kind: 'add', id: folder.id, ids: [1] })
  await sync(a)
  assert.equal(undo(), 'partial')
  await sync(b)
  assert.deepEqual(b.folders.value[0].ids, [0, 1])
  const undoAgain = a.actions.edit({ kind: 'remove', id: folder.id, ids: [0] })
  await sync(b)
  b.actions.edit({ kind: 'delete', id: folder.id })
  await sync(a)
  undoAgain()
  await sync(b)
  assert.deepEqual(b.folders.value, [])
})

test('Undo folder creation keeps unrelated folders and preserves a subsequently edited folder', async () => {
  const { a, b, sync } = twoTabs({ saved: [0, 6, 1] })
  const undo = a.actions.edit({ kind: 'create', folder })
  await sync(b)
  const other = { id: 'other', name: 'Other', ids: [] }
  b.actions.edit({ kind: 'create', folder: other })
  await sync(a)
  undo()
  await sync(b)
  assert.deepEqual(b.folders.value, [other])
  const undoAgain = a.actions.edit({ kind: 'create', folder })
  await sync(b)
  b.actions.edit({ kind: 'add', id: folder.id, ids: [1] })
  await sync(a)
  undoAgain()
  await sync(b)
  assert.deepEqual(b.folders.value, [other, { ...folder, ids: [0, 6, 1] }])
})

test('Undo folder deletion respects new names, membership and folder order', async () => {
  const other = { id: 'other', name: 'Other', ids: [] }
  const { a, b, sync } = twoTabs({ saved: [0, 6], folders: [folder, other] })
  const undo = a.actions.edit({ kind: 'delete', id: folder.id })
  await sync(b)
  b.actions.remove([6])
  b.actions.edit({ kind: 'add', id: other.id, ids: [0] })
  await sync(a)
  undo()
  await sync(b)
  assert.deepEqual(b.folders.value, [
    { ...folder, ids: [0] },
    { ...other, ids: [0] },
  ])
  const undoAgain = a.actions.edit({ kind: 'delete', id: folder.id })
  await sync(b)
  const replacement = { id: 'new', name: folder.name.toUpperCase(), ids: [] }
  b.actions.edit({ kind: 'create', folder: replacement })
  await sync(a)
  undoAgain()
  await sync(b)
  assert.deepEqual(
    b.folders.value.map((item) => item.id),
    [other.id, replacement.id],
  )
})

test('Undo clear merges recent views and repeated requests behind newer activity within limits', async () => {
  const old = Array.from({ length: 100 }, (_, i) => ({ ...request, time: 100 - i }))
  const { a, b, sync } = twoTabs({ recent: [0, 6, 1], requests: old })
  const undo = a.actions.clearHistory('recent')
  await sync(b)
  b.recent.value = [6, 3]
  await nextTick()
  undo()
  await sync(b)
  assert.deepEqual(b.recent.value, [6, 3, 0, 1])
  const undoRequests = a.actions.clearHistory('downloads')
  await sync(b)
  const latest = { ...request, time: 101 }
  b.requests.value = [latest, latest]
  await nextTick()
  undoRequests()
  await sync(b)
  assert.deepEqual(b.requests.value, [latest, latest, ...old.slice(0, 98)])
})
