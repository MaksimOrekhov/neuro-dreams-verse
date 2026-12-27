import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { capacity, volumes } from './capacity.mjs'

const MiB = 2 ** 20
const budget = { mediaBytes: 3 * MiB, databaseEstimate: 64 * MiB }
function mock(layout, mediaFree, databaseFree) {
  const media = 'private-media'
  return {
    media,
    dbVolume: layout === 'unknown' ? undefined : 'private-data',
    fsIdentity: async (path) => ({
      device: path === media || layout === 'shared' ? '1' : '2',
      directory: path,
    }),
    free: async (path) => (path === media ? mediaFree : databaseFree),
  }
}
async function inspect(ctx, required = budget) {
  return capacity(ctx, { ...required, ...(await volumes(ctx)) })
}
for (const [layout, m, d, expected] of [
  ['shared', 100, 100, true],
  ['shared', 67, 67, true],
  ['shared', 66, 66, false],
  ['separate', 50, 500, true],
  ['separate', 3, 64, true],
  ['separate', 2, 500, false],
  ['separate', 500, 63, false],
  ['separate', 0, 0, false],
  ['unknown', 500, null, null],
  ['unknown', 66, null, false],
])
  test(`disk ${layout}, media ${m} MiB, database ${d ?? 'unknown'} MiB`, async () => {
    const result = await inspect(mock(layout, m * MiB, d * MiB))
    assert.equal(result.capacity.storageLayout, layout)
    assert.equal(result.capacity.sufficient, expected)
    assert.equal(result.capacity.database.availableBytes, d === null ? null : d * MiB)
    assert.equal(result.capacity.media.minimumBytes, (layout === 'separate' ? 3 : 67) * MiB)
    assert.deepEqual(result.conflicts, expected === false ? ['insufficient_space'] : [])
    assert.deepEqual(
      result.warnings,
      layout === 'unknown' ? ['confirm_database_space_separately'] : [],
    )
    assert.doesNotMatch(JSON.stringify(result), /private-/)
  })

test('one byte short on either device and a zero budget on retry', async () => {
  for (const ctx of [
    mock('shared', 67 * MiB - 1, 67 * MiB),
    mock('shared', 67 * MiB, 67 * MiB - 1),
    mock('separate', 3 * MiB - 1, 64 * MiB),
    mock('separate', 3 * MiB, 64 * MiB - 1),
  ])
    assert.equal((await inspect(ctx)).capacity.sufficient, false)
  for (const layout of ['shared', 'separate'])
    assert.equal(
      (await inspect(mock(layout, 0, 0), { mediaBytes: 0, databaseEstimate: 0 })).capacity
        .sufficient,
      true,
    )
})
test('no rounding for capacity above Number.MAX_SAFE_INTEGER', async () => {
  const large = 2n ** 60n
  const required = { mediaBytes: large, databaseEstimate: 1 }
  const ok = await inspect(mock('shared', large + 1n, large + 1n), required)
  assert.equal(ok.capacity.sufficient, true)
  assert.equal(JSON.parse(JSON.stringify(ok)).capacity.media.minimumBytes, String(large + 1n))
  assert.equal((await inspect(mock('shared', large, large), required)).capacity.sufficient, false)
})
test('volume lookup failures do not imply independent capacity or disclose paths', async () => {
  const failure = () => {
    throw Error('private-error')
  }
  const ctx = mock('separate', 50 * MiB, 500 * MiB)
  for (const broken of [
    { fsIdentity: failure },
    { free: (path) => (path === ctx.media ? 50 * MiB : failure()) },
  ]) {
    const result = await inspect({ ...ctx, ...broken })
    assert.equal(result.capacity.sufficient, false)
    assert.deepEqual(result.warnings, ['confirm_database_space_separately'])
    assert.doesNotMatch(JSON.stringify(result), /private-/)
  }
  const unreadable = await inspect({ ...ctx, free: failure })
  assert.deepEqual(unreadable.conflicts, ['media_capacity_unavailable'])
  const unknown = await inspect({
    ...ctx,
    dbVolume: 'unavailable',
    fsIdentity: failure,
    free: () => 500 * MiB,
  })
  assert.equal(unknown.capacity.sufficient, null)
  assert.equal(unknown.capacity.storageLayout, 'unknown')
})

test('real sibling directories on the same volume share the budget', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ndv-capacity-'))
  try {
    const media = join(root, 'media'),
      dbVolume = join(root, 'db')
    await mkdir(media)
    await mkdir(dbVolume)
    const disk = await volumes({ media, dbVolume })
    assert.equal(disk.storageLayout, 'shared')
    assert.notEqual((await volumes({ media, dbVolume: root })).binding, disk.binding)
    assert.equal(
      (await inspect({ media, dbVolume, free: () => 67 * MiB - 1 })).capacity.sufficient,
      false,
    )
    assert.equal(
      (await inspect({ media, dbVolume: join(root, 'missing') })).capacity.sufficient,
      null,
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
