import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { release, manifest } from '../src/catalog/contract.ts'
import { operation, library, result } from '../src/library/contract.ts'

const operationId = randomUUID()
function accepts(id) {
  const command = (type) =>
    operation.safeParse({ operationId, expectedRevision: '0', command: { type, releaseId: id } })
      .success
  const ref = { kind: 'bookmark', releaseId: id }
  return [
    release.shape.id.safeParse(id).success,
    manifest.shape.home.shape.collections.element.safeParse(id).success,
    manifest.shape.home.shape.featured.element.shape.release.safeParse(id).success,
    command('bookmark'),
    command('unbookmark'),
    library.safeParse({ revision: '1', saved: [], folders: [], bookmarks: [id] }).success,
    result.safeParse({
      operationId,
      revision: '2',
      changed: true,
      undo: { restored: [ref], skipped: [{ item: ref, reason: 'MODIFIED' }] },
    }).success,
  ]
}
for (const size of [1, 255, 256, 257, 2599, 2600, 2601, 65536]) {
  test('catalog and library release IDs at ' + size + ' ASCII bytes', () => {
    assert.deepEqual(accepts('Z'.repeat(size)), Array(7).fill(size <= 2600))
  })
}
test('release alphabet and exact reserved spelling', () => {
  for (const id of ['', ' ', ' a', 'a ', 'a b', 'a\n', '_x', '-x', 'a/b', 'a.b', 'é', 'a月', 'All'])
    assert.deepEqual(accepts(id), Array(7).fill(false), id)
  for (const id of ['0', 'A_b-9', 'all', 'ALL'])
    assert.deepEqual(accepts(id), Array(7).fill(true), id)
})
