// Run only inside the offline benchmark container, on its own bounded tmpfs.
import assert from 'node:assert/strict'
import { mkdtemp, statfs, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { LocalStorage } from '../../src/media/local.ts'
import { fixture, review } from './fixture.mjs'
import { migrate } from './engine.mjs'
import { inspectSource } from './source.mjs'
import { synthetic } from '../../test/synthetic.mjs'

const root = '/ndv-quota'
assert.equal(process.platform, 'linux')
assert.equal(process.env.NDV_CGROUP, '1')
assert.equal(tmpdir(), root)
const fs = await statfs(root)
assert.equal(fs.type, 0x01021994) // TMPFS_MAGIC
assert.equal(fs.blocks * fs.bsize, 8 * 2 ** 20)
// Keep this volume test bounded even as the approved catalog grows.
const input = await mkdtemp(join(root, 'input-'))
const data = await synthetic(3, input)
const load = () => inspectSource({ data, root: input, archive: { revision: 'quota', history: [] } })
await fixture(async (ctx) => {
  const { report, expect } = await review(ctx)
  assert.equal(report.capacity.storageLayout, 'separate')
  assert.equal(report.capacity.sufficient, true)
  assert.ok(report.capacity.media.availableBytes < report.capacity.database.requiredBytes)
  const shared = await migrate({ ...ctx, dbVolume: root }, 'plan')
  assert.equal(shared.capacity.storageLayout, 'shared')
  assert.deepEqual(shared.conflicts, ['insufficient_space'])
  const unknown = await migrate({ ...ctx, dbVolume: undefined }, 'plan')
  assert.equal(unknown.capacity.storageLayout, 'unknown')
  assert.deepEqual(unknown.warnings, ['confirm_database_space_separately'])
  assert.deepEqual(unknown.conflicts, ['insufficient_space'])
  const options = { report, expect }
  const filler = join(input, 'reserve')
  let writing = false
  class Exhausted extends LocalStorage {
    async stage(file, stream) {
      const free = await statfs(root)
      await writeFile(filler, Buffer.alloc(free.bavail * free.bsize), { flag: 'wx' })
      writing = true
      return super.stage(file, stream)
    }
  }
  try {
    await assert.rejects(migrate({ ...ctx, store: new Exhausted(ctx.media) }, 'apply', options), {
      code: 'ENOSPC',
    })
    assert.ok(writing)
    assert.equal((await ctx.query('select * from catalog_publication')).rowCount, 0)
    assert.equal((await ctx.query('select * from works')).rowCount, 0)
  } finally {
    await rm(filler, { force: true })
  }
  const applied = await migrate(ctx, 'apply', options)
  assert.equal(applied.result, 'applied')
  assert.equal((await migrate(ctx, 'reconcile')).projection, applied.projection)
  assert.equal((await migrate(ctx, 'apply', options)).result, 'unchanged')
  console.log(
    'NDV43_LINUX',
    JSON.stringify({
      tmpfs: fs.blocks * fs.bsize,
      shared: shared.conflicts,
      unknown: unknown.warnings,
      separate: report.capacity,
      write: 'ENOSPC',
      resume: applied.result,
      repeat: 'unchanged',
    }),
  )
}, load)
