import { realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { settings } from '../../src/bootstrap.ts'
import { privateRoot, requireSafe } from './vault.mjs'

export const source = (ctx) => ({
  ...settings(),
  media: ctx.media,
  database: { ...settings().database, database: ctx.runtime.database.database },
})
export async function lab(run) {
  const config = settings()
  requireSafe(
    config.database.database === 'ndv_test' && config.database.host === '127.0.0.1',
    'target',
  )
  const parent = await realpath(tmpdir())
  const root = await privateRoot(join(parent, 'ndv-vault-' + randomUUID()), true)
  const target = (drill) => ({
    drill,
    dbVolume: process.env.NDV_DB_VOLUME,
    password: randomUUID(),
    media: join(parent, 'ndv-restore-' + randomUUID()),
  })
  try {
    return await run({ root, target, config })
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 4 })
  }
}
