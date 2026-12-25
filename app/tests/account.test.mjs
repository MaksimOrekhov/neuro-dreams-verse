import { test } from 'node:test'
import assert from 'node:assert/strict'
import { batch, empty, preview, project } from '../src/account/model.ts'
import { enqueue, replaceHead, fingerprint, maxEntries } from '../src/account/journal.ts'

test('guest plan keeps ID case and order, skips unavailable and protects existing folders', async () => {
  const long = 'Z'.repeat(2600)
  const name = '🌙'.repeat(16)
  const guest = {
    saved: [0, 10001, Number.MAX_SAFE_INTEGER, 17],
    bookmarks: ['Myth', 'myth', 'All', long, long + 'z'],
    folders: [
      { id: 'a', name, ids: [0, 17, 10001] },
      { id: 'b', name: 'Saved', ids: [] },
    ],
  }
  const original = structuredClone(guest)
  const server = { ...empty(), saved: [10001], folders: [{ id: 'c', name, ids: [] }] }
  const plan = preview(guest, server, new Set(guest.saved.slice(0, 3)), new Set(guest.bookmarks))
  assert.equal(plan.unavailable, 3)
  assert.equal(plan.duplicate, 1)
  assert.deepEqual(plan.bookmarks, ['Myth', 'myth', long])
  assert.equal(plan.folders[0].name, '🌙'.repeat(14) + ' (2)')
  const final = batch(plan).reduce(project, server)
  assert.deepEqual(final.saved, [10001, 0, Number.MAX_SAFE_INTEGER])
  assert.deepEqual(
    final.folders.map((f) => f.ids),
    [[], [0, 10001], []],
  )
  assert.deepEqual(guest, original)
  assert.notEqual(await fingerprint(guest), await fingerprint({ ...guest, saved: [0] }))
})
test('large import chunks at 1000 with a stable folder reference', () => {
  const ids = Array.from({ length: 10000 }, (_, i) => i)
  const commands = batch({ saved: ids, bookmarks: [], folders: [{ name: 'Night', ids }] })
  assert.equal(commands.length, 20)
  assert.deepEqual(commands.reduce(project, empty()).folders[0].ids, ids)
})
test('offline journal preserves bigint bases, dependencies and Undo after rebase', () => {
  const d = { owner: 'alice', queue: [], aliases: {} }
  const [item] = enqueue(d, [{ type: 'save', ids: [0] }], '9007199254740993')
  enqueue(d, [{ type: 'undo', target: item.operationId }], item.expectedRevision)
  replaceHead(d, '9007199254740995', item.command)
  assert.notEqual(item.operationId, d.queue[0].operationId)
  assert.equal(d.queue[1].command.target, d.queue[0].operationId)
  assert.equal(d.queue[1].after, d.queue[0].operationId)
  assert.equal(d.queue[0].expectedRevision, '9007199254740995')
})
test('queue rejects excess count and bytes', () => {
  for (const commands of [
    Array(maxEntries + 1).fill({ type: 'save', ids: [1] }),
    Array(200).fill({
      type: 'save',
      ids: Array.from({ length: 1000 }, (_, i) => Number.MAX_SAFE_INTEGER - i),
    }),
  ])
    assert.throws(
      () => enqueue({ owner: 'a', aliases: {}, queue: [] }, commands, '0'),
      /Queue full/,
    )
})
test('optimistic move and unsave preserve independent folder members', () => {
  const s = {
    ...empty(),
    saved: [0, 1, 2],
    folders: [
      { id: 'a', name: 'Night', ids: [0, 2] },
      { id: 'b', name: 'Light', ids: [1] },
    ],
  }
  const moved = project(s, { type: 'move', from: 'a', to: 'b', ids: [0] })
  assert.deepEqual(
    moved.folders.map((f) => f.ids),
    [[2], [1, 0]],
  )
  assert.deepEqual(project(moved, { type: 'unsave', ids: [1] }).folders[1].ids, [0])
  assert.deepEqual(s.folders[0].ids, [0, 2])
})
