import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { captureSpace, reserveBytes } from './space.mjs'
import { copyObjects, dump } from './snapshot.mjs'

const MiB = 1024 ** 2
const files = [{ bytes: 3 * MiB }, { bytes: 2 * MiB }]
function fixture() {
  const disk = { vault: 2048 * MiB, db: 2048 * MiB, media: 2048 * MiB }
  const reports = []
  const start = (overrides = {}) =>
    captureSpace('vault', 'media', 8 * MiB, files, {
      dbVolume: 'db',
      free: async (path) => disk[path],
      onSpace: (report) => reports.push(report),
      ...overrides,
    })
  return { disk, reports, start }
}

test('capture budgets database, deduplicated media, metadata and reserve before COPY', async () => {
  const { disk, reports, start } = fixture()
  await start()
  const report = reports.at(-1)
  assert.equal(report.databaseBytes, 8 * MiB)
  assert.equal(report.mediaBytes, 5 * MiB)
  assert.ok(report.estimatedBytes > 13 * MiB)
  assert.equal(report.reserveBytes, 512 * MiB)
  assert.equal(report.requiredBytes, report.estimatedBytes + reserveBytes)
  assert.equal(report.low, false)
  disk.vault = report.requiredBytes
  await assert.rejects(start(), /^Error: space$/)
  assert.equal(reports.at(-1).low, true)
  disk.vault = 2048 * MiB
  disk.db = reserveBytes
  await assert.rejects(start(), /space_database/)
  assert.equal(reports.at(-1).databaseFree, reserveBytes)
  disk.media = MiB
  await start({ dbVolume: undefined })
  assert.equal(reports.at(-1).databaseFree, null)
  assert.equal(reports.at(-1).low, true)
  await assert.rejects(start({ reserveBytes: -1 }), /space/)
  disk.db = NaN
  await assert.rejects(start(), /space_probe/)
})

test('text COPY expansion stops before spending the space reserved for media', async () => {
  const { disk, reports, start } = fixture()
  const space = await start()
  const parent = await realpath(tmpdir())
  const dir = await mkdtemp(join(parent, 'ndv-copy-'))
  const path = join(dir, 'users.copy')
  async function* rows() {
    yield Buffer.alloc(MiB)
    disk.vault = reserveBytes + 4 * MiB
    yield Buffer.alloc(65536)
  }
  try {
    const client = { query: () => Readable.from(rows()) }
    await assert.rejects(dump(client, { name: 'users', cols: 'id' }, path, 2, space), /space/)
    assert.ok((await stat(path)).size <= MiB)
    assert.equal(reports.at(-1).low, true)
    assert.ok(reports.at(-1).requiredBytes >= reserveBytes + 5 * MiB)
  } finally {
    assert.equal(dirname(await realpath(dir)), parent)
    await rm(dir, { recursive: true, maxRetries: 3 })
  }
})

test('guard the next media stage and manifest when another writer uses the vault', async () => {
  const { disk, reports, start } = fixture()
  const space = await start({ reserveBytes: 32 * MiB })
  const streams = []
  const source = {
    async read() {
      const input = Readable.from([])
      streams.push(input)
      return input
    },
  }
  let commits = 0
  const target = {
    async stage() {
      return {
        async commit() {
          ++commits
          disk.vault = 32 * MiB
        },
      }
    },
  }
  await assert.rejects(copyObjects(source, target, files, space), /space/)
  assert.equal(commits, 1)
  assert.ok(streams.every((stream) => stream.destroyed))
  assert.equal(reports.at(-2).requiredBytes - reports.at(-1).requiredBytes, files[0].bytes)
  disk.vault = 64 * MiB
  await space.beforeObject(files[1].bytes)
  disk.vault = 34 * MiB
  await assert.rejects(space.beforeManifest(MiB), /space/)
  disk.vault = 64 * MiB
  await space.beforeManifest(MiB)
})
