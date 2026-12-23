import test from 'node:test'
import assert from 'node:assert/strict'
import { createPinia } from 'pinia'
import { nextTick } from 'vue'
import { defineLibraryStore } from '../src/stores/library.ts'

function tabs(initial = {}) {
  const values = new Map(Object.entries(initial).map(([field, value]) => ['ndv.' + field, JSON.stringify(value)]))
  const useStore = defineLibraryStore(() => ({
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value)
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

  test('Undo distinguishes repeated membership changes within a batch with events ' + mode, async () => {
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
  })
}

test('normal Undo and unrelated changes remain independent', async () => {
  const { a, b, open } = tabs({ saved: [6], folders: [folder], compact: true, collections: ['Nature'] })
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
