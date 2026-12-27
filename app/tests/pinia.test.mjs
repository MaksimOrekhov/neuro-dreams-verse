import test from 'node:test'
import assert from 'node:assert/strict'
import { createPinia } from 'pinia'
import { nextTick } from 'vue'
import { defineLibraryStore } from '../src/stores/library.ts'

function tabs(initial = {}) {
  const values = new Map(
    Object.entries(initial).map(([field, value]) => ['ndv.' + field, JSON.stringify(value)]),
  )
  const useStore = defineLibraryStore(() => ({
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  }))
  const open = () => useStore(createPinia())
  return { a: open(), b: open(), open, values }
}

async function deliver(tab) {
  await nextTick()
  tab.load()
  await nextTick()
  assert.equal(tab.temporary, false)
}

const folder = { id: 'legacy', name: 'Moon', ids: [] }
const file = (tab, kind, ids) => tab.edit({ kind, ids, id: folder.id }, kind)

test('bookmark Undo keeps order and independent changes, even with delayed events', async () => {
  const { a, b, open } = tabs({ collections: ['A', 'B', 'C'] })
  a.bookmark('B')
  await deliver(b)
  b.bookmark('D')
  await nextTick()
  a.undo()
  await nextTick()
  assert.deepEqual(open().bookmarks, ['A', 'B', 'C', 'D'])
})

test('bookmark Undo cannot override a newer remove and re-add in another tab', async () => {
  const { a, b, open } = tabs()
  a.bookmark('A')
  await deliver(b)
  b.bookmark('A')
  await nextTick()
  b.bookmark('A')
  await nextTick()
  a.undo()
  await nextTick()
  assert.deepEqual(open().bookmarks, ['A'])
})

for (const kind of ['remove', 'delete']) {
  for (const delayed of [false, true]) {
    test(`Undo folder ${kind} respects re-saves with ${delayed ? 'delayed' : 'delivered'} events`, async () => {
      const { a, b, open } = tabs({ saved: [0], folders: [{ ...folder, ids: [0] }] })
      if (kind === 'remove') file(a, kind, [0])
      else a.edit({ kind, id: folder.id }, 'Delete')
      await deliver(b)
      b.toggle(0)
      await nextTick()
      if (!delayed) await deliver(a)
      b.toggle(0)
      await nextTick()
      if (!delayed) await deliver(a)
      a.undo()
      await deliver(b)
      for (const tab of [a, b, open()]) {
        assert.deepEqual(tab.saved, [0])
        assert.deepEqual(tab.folders, [folder])
      }
    })
  }

  test(`Undo folder ${kind} restores unchanged legacy and tokenized members only`, async () => {
    const { a, b, open } = tabs({ saved: [0, 1], folders: [{ ...folder, ids: [0, 1] }] })
    a.toggle(2)
    file(a, 'add', [2])
    await deliver(b)
    if (kind === 'remove') file(a, kind, [0, 1, 2])
    else a.edit({ kind, id: folder.id }, 'Delete')
    await deliver(b)
    b.toggle(0)
    await nextTick()
    b.toggle(0)
    b.toggle(3)
    await nextTick()
    a.undo()
    await nextTick()
    assert.deepEqual(open().folders[0].ids, [1, 2])
    assert.deepEqual(open().saved, [1, 2, 0, 3])
  })
}

for (const delayed of [false, true]) {
  const mode = delayed ? 'delayed' : 'delivered'
  test('Undo skips a newer save of ID zero with events ' + mode, async () => {
    const { a, b, open } = tabs()
    a.toggle(0)
    await deliver(b)
    b.toggle(0)
    if (!delayed) await deliver(a)
    b.toggle(0)
    if (!delayed) await deliver(a)
    await nextTick()
    a.undo()
    await deliver(b)
    for (const tab of [a, b, open()]) assert.deepEqual(tab.saved, [0])
  })

  test(
    'Undo distinguishes repeated membership changes within a batch with events ' + mode,
    async () => {
      const { a, b, open } = tabs({ saved: [0, 1, 2], folders: [folder] })
      file(a, 'add', [0, 1])
      await deliver(b)
      file(b, 'remove', [0])
      if (!delayed) await deliver(a)
      file(b, 'add', [0, 2])
      if (!delayed) await deliver(a)
      await nextTick()
      a.undo()
      await deliver(b)
      for (const tab of [a, b, open()]) assert.deepEqual(tab.folders[0].ids, [0, 2])
    },
  )
}

test('normal Undo and unrelated changes remain independent', async () => {
  const { a, b, open } = tabs({
    saved: [6],
    folders: [folder],
    compact: true,
    collections: ['Nature'],
  })
  a.toggle(0)
  await deliver(b)
  b.toggle(2)
  file(b, 'add', [6])
  await nextTick()
  a.undo()
  await deliver(b)
  assert.deepEqual(b.saved, [6, 2])
  assert.deepEqual(b.folders[0].ids, [6])
  b.undo()
  await nextTick()
  const restored = open()
  assert.deepEqual(restored.folders, [folder])
  assert.deepEqual(restored.bookmarks, ['Nature'])
  assert.equal(restored.compact, true)
})

test('Undo removal respects a subsequent save and removal with identical final IDs', async () => {
  const { a, b, open } = tabs({ saved: [0, 1] })
  a.remove([0, 1])
  await deliver(b)
  b.toggle(0)
  b.toggle(0)
  await nextTick()
  a.undo()
  await nextTick()
  assert.deepEqual(open().saved, [1])
})

test('folder creation cannot be undone after another tab changes and restores its members', async () => {
  const { a, b, open } = tabs({ saved: [0] })
  a.edit({ kind: 'create', folder }, 'Create')
  await deliver(b)
  file(b, 'add', [0])
  file(b, 'remove', [0])
  await nextTick()
  a.undo()
  await nextTick()
  assert.deepEqual(open().folders, [folder])
})

test('a later unfile takes precedence over Undo of the earlier unfile', async () => {
  const { a, b, open } = tabs({ saved: [0], folders: [{ ...folder, ids: [0] }] })
  file(a, 'remove', [0])
  await deliver(b)
  file(b, 'add', [0])
  await nextTick()
  file(b, 'remove', [0])
  await nextTick()
  a.undo()
  await nextTick()
  assert.deepEqual(open().folders, [folder])
})

test('legacy library migrates once and damaged tokens cannot authorize a stale Undo', async () => {
  const { a, open, values } = tabs({ saved: [6, 6, 42], recent: [0], dense: true })
  assert.deepEqual(a.saved, [6, 42])
  assert.equal(values.get('ndv.recovery.saved.0'), '[6,6,42]')
  a.toggle(0)
  await nextTick()
  values.set('ndv.undo.v1', '{')
  a.undo()
  await nextTick()
  const restored = open()
  assert.deepEqual(restored.saved, [6, 42, 0])
  assert.deepEqual(restored.recent, [0])
  assert.equal(restored.dense, true)
  assert.equal(values.get('ndv.recovery.undo.v1.0'), '{')
  assert.equal(values.has('ndv.recovery.saved.1'), false)
})

test('quota failure while marking an edit preserves normal in-memory Undo', async () => {
  const useStore = defineLibraryStore(() => ({
    getItem: (key) => (key === 'ndv.version' ? '1' : null),
    setItem() {
      throw new DOMException('Full', 'QuotaExceededError')
    },
  }))
  const store = useStore(createPinia())
  store.toggle(0)
  await nextTick()
  assert.equal(store.temporary, true)
  assert.deepEqual(store.saved, [0])
  store.undo()
  assert.deepEqual(store.saved, [])
})
test('unavailable IDs survive two writers, history edits, folder changes and stale Undo', async () => {
  const hidden = 34567
  const record = { id: hidden, width: 100, height: 200, time: 55, format: 'JPG' }
  const { a, b, open } = tabs({
    saved: [0, hidden],
    recent: [hidden, 0],
    requests: [record, { ...record, id: 0 }],
    collections: ['Case_X', 'case_x'],
    folders: [{ ...folder, ids: [hidden] }],
  })
  b.clearHistory('recent')
  await nextTick()
  b.clearHistory('downloads')
  await deliver(a)
  a.remove([hidden])
  await deliver(b)
  b.toggle(hidden)
  await nextTick()
  file(b, 'add', [hidden])
  await nextTick()
  a.undo()
  await nextTick()
  const restored = open()
  assert.deepEqual(restored.saved, [0, hidden])
  assert.deepEqual(restored.recent, [hidden])
  assert.deepEqual(restored.requests, [record])
  assert.deepEqual(restored.bookmarks, ['Case_X', 'case_x'])
  assert.deepEqual(restored.folders[0].ids, [hidden])
})

test('A single Undo reverses mixed saving and filing without disturbing existing order', async () => {
  const personal = { ...folder, ids: [1, 0] }
  const second = { id: 'b', name: 'Second', ids: [1, 5] }
  const initial = { saved: [5, 1, 0], folders: [personal, second] }
  const { a, open } = tabs(initial)
  const create = { id: 'c', name: 'Third' }
  assert.equal(a.file({ ids: [0, 1, 2], to: [folder.id, second.id], create }, 'Filed'), true)
  await nextTick()
  assert.deepEqual(open().saved, [5, 1, 0, 2])
  assert.deepEqual(open().folders, [
    { ...personal, ids: [1, 0, 2] },
    { ...second, ids: [1, 5, 0, 2] },
    { ...create, ids: [0, 1, 2] },
  ])
  a.undo()
  await nextTick()
  assert.deepEqual(open().saved, initial.saved)
  assert.deepEqual(open().folders, initial.folders)
})

test('Undo of a grouped move respects a newer re-save and unrelated folder updates', async () => {
  const { a, b, open } = tabs({
    saved: [0, 1, 2, 3],
    folders: [
      { ...folder, ids: [2, 0, 1] },
      { id: 'b', name: 'Second', ids: [1] },
    ],
  })
  assert.equal(a.file({ ids: [0, 1, 3], from: folder.id, to: ['b'] }, 'Moved'), false)
  assert.equal(a.file({ ids: [0, 1], from: folder.id, to: ['b'] }, 'Moved'), true)
  await deliver(b)
  b.toggle(0)
  await nextTick()
  b.toggle(0)
  file(b, 'add', [3])
  await nextTick()
  a.undo()
  await nextTick()
  assert.deepEqual(open().saved, [1, 2, 3, 0])
  assert.deepEqual(open().folders, [
    { ...folder, ids: [2, 1, 3] },
    { id: 'b', name: 'Second', ids: [1] },
  ])
})

test('Undo keeps new favorites and folders used by another tab', async () => {
  const { a, b, open } = tabs({ folders: [folder] })
  const create = { id: 'added', name: 'First set' }
  a.file({ ids: [0, 1], to: [folder.id], create }, 'Filed')
  await deliver(b)
  b.edit({ kind: 'rename', id: create.id, name: 'Updated set' }, 'Renamed')
  b.edit({ kind: 'remove', id: create.id, ids: [1] }, 'Removed')
  await nextTick()
  a.undo()
  await nextTick()
  assert.deepEqual(open().saved, [0])
  assert.deepEqual(open().folders, [folder, { ...create, name: 'Updated set', ids: [0] }])
})

test('Undo of a rename cannot take a name now owned by another folder', async () => {
  const { a, b, open } = tabs({ folders: [folder] })
  a.edit({ kind: 'rename', id: folder.id, name: 'Sun' }, 'Renamed')
  await deliver(b)
  const later = { id: 'b', name: 'moon', ids: [] }
  b.edit({ kind: 'create', folder: later }, 'Created')
  await nextTick()
  a.undo()
  await nextTick()
  assert.deepEqual(open().folders, [{ ...folder, name: 'Sun' }, later])
})

test('Undo keeps all edit tokens for a batch larger than the normal history limit', async () => {
  const { a, open } = tabs({ folders: [folder] })
  const ids = Array.from({ length: 620 }, (_, i) => i)
  a.file({ ids, to: [folder.id] }, 'Filed')
  await nextTick()
  assert.deepEqual(open().folders[0].ids, ids)
  a.undo()
  await nextTick()
  assert.deepEqual(open().saved, [])
  assert.deepEqual(open().folders, [folder])
})

test('Clearing unavailable recent views leaves known views and undoes in order', async () => {
  const { a, open } = tabs({ recent: [0, 99001, 2, 99002, 1] })
  a.clearHistory('recent', true)
  await nextTick()
  assert.deepEqual(open().recent, [0, 2, 1])
  a.undo()
  await nextTick()
  assert.deepEqual(open().recent, [0, 99001, 2, 99002, 1])
})

test('Account filing uses one journal submission with capped commands and no guest writes', async () => {
  const { a, open } = tabs({ saved: [5], folders: [folder] })
  const ids = Array.from({ length: 1010 }, (_, i) => i)
  const queue = []
  let reverted = 0
  a.enable(() => ({
    guestMode: false,
    data: { saved: [0], bookmarks: [], folders: [folder] },
    sync: {
      submit(commands) {
        queue.push(commands)
        return () => {
          reverted++
        }
      },
    },
  }))
  const create = { id: 'target', name: 'Target' }
  assert.equal(a.file({ ids, to: [folder.id], create }, 'Filed'), true)
  assert.deepEqual(queue, [
    [
      { type: 'save', ids: ids.slice(1, 1001) },
      { type: 'save', ids: ids.slice(1001) },
      { type: 'createFolder', folderId: create.id, name: create.name, ids: ids.slice(0, 1000) },
      { type: 'add', folderId: folder.id, ids: ids.slice(0, 1000) },
      { type: 'add', folderId: create.id, ids: ids.slice(1000) },
      { type: 'add', folderId: folder.id, ids: ids.slice(1000) },
    ],
  ])
  a.undo()
  a.undo()
  assert.equal(reverted, 1)
  await nextTick()
  assert.deepEqual(open().saved, [5])
  assert.deepEqual(open().folders, [folder])
})

test('Undo interleaves removed history behind a known work revisited in another tab', async () => {
  const { a, open } = tabs({ recent: [0, 99001, 2, 1] })
  a.clearHistory('recent', true)
  await nextTick()
  const b = open()
  b.visit(2)
  await nextTick()
  a.undo()
  await nextTick()
  assert.deepEqual(open().recent, [2, 0, 99001, 1])
})

test('Account moves avoid empty receipts and seed a new destination before moving', () => {
  const { a } = tabs()
  const queue = []
  const from = { id: 'from', name: 'Source', ids: [0, 1] }
  const other = { id: 'other', name: 'Other', ids: [0] }
  const create = { id: 'new', name: 'New' }
  a.enable(() => ({
    guestMode: false,
    data: { saved: [0, 1], bookmarks: [], folders: [folder, from, other] },
    sync: {
      submit(commands) {
        queue.push(commands)
        return () => {}
      },
    },
  }))
  a.file({ ids: [0], from: from.id, to: [folder.id, other.id] }, 'Moved')
  a.file({ ids: [0, 1], from: from.id, to: [other.id], create }, 'Moved')
  assert.deepEqual(queue, [
    [{ type: 'move', from: from.id, to: folder.id, ids: [0] }],
    [
      { type: 'createFolder', folderId: create.id, name: create.name, ids: [0, 1] },
      { type: 'move', from: from.id, to: create.id, ids: [0, 1] },
      { type: 'add', folderId: other.id, ids: [1] },
    ],
  ])
})
