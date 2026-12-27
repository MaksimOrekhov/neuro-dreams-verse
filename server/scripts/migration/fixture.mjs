import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { disposable } from '../../test/disposable.mjs'
import { LocalStorage } from '../../src/media/local.ts'
import { approved } from './source.mjs'
import { migrate } from './engine.mjs'
import assert from 'node:assert/strict'

export function fixture(run, load = approved) {
  return disposable(async ({ pool, upgrade, runtime }) => {
    const media = await mkdtemp(join(tmpdir(), 'ndv-migration-'))
    const store = new LocalStorage(media)
    const client = await pool.connect()
    try {
      await upgrade(media)
      await store.initialize()
      return await run({
        pool,
        store,
        media,
        client,
        query: client.query.bind(client),
        runtime,
        load,
        dbVolume: process.env.NDV_DB_VOLUME,
      })
    } finally {
      client.release(true)
      await rm(media, { recursive: true, force: true, maxRetries: 3 })
    }
  })
}
export async function review(ctx) {
  const plan = await migrate(ctx, 'plan')
  assert.equal(plan.result, 'planned')
  const expect = plan.token
  const report = await migrate(ctx, 'verify', { report: plan, expect })
  return { report, expect }
}
