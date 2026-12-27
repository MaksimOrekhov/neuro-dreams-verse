import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { realpath } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { settings } from '../../src/bootstrap.ts'
import {
  Failure,
  exists,
  exclusive,
  privateRoot,
  requireSafe,
  list,
  verify,
  size,
  distinct,
} from './vault.mjs'
import { reserveBytes } from './space.mjs'
import { tables, capture } from './snapshot.mjs'
import { recover, check } from './restore.mjs'
import { prune, diagnostics, log } from './operations.mjs'

const env = process.env
const operation = process.argv[2]
const start = performance.now()
const event = {
  requestId: randomUUID(),
  at: new Date().toISOString(),
  level: 'info',
  operation: 'backup',
  code: 'ok',
  category: null,
}
let result, root
const options = {
  create: [],
  list: [],
  verify: ['id'],
  restore: ['id', 'retain-identity'],
  check: ['id'],
  drill: ['id'],
  prune: ['keep', 'dry-run', 'confirm'],
  diagnostics: [],
}
async function run() {
  requireSafe(Object.hasOwn(options, operation), 'command')
  event.operation = operation
  const { values: v } = parseArgs({
    args: process.argv.slice(3),
    options: Object.fromEntries(
      [...options[operation], 'json'].map((k) => [
        k,
        { type: ['json', 'dry-run', 'retain-identity'].includes(k) ? 'boolean' : 'string' },
      ]),
    ),
  })
  requireSafe(env.NDV_BACKUP_ROOT, 'vault')
  if (env.NDV_MEDIA_ROOT) distinct(env.NDV_BACKUP_ROOT, env.NDV_MEDIA_ROOT)
  root = await privateRoot(
    env.NDV_BACKUP_ROOT,
    operation === 'create' && !(await exists(env.NDV_BACKUP_ROOT)),
  )
  return exclusive(root, async () => {
    try {
      switch (operation) {
        case 'create': {
          const { m, lockMs } = await capture(settings(), root, {
            dbVolume: env.NDV_DB_VOLUME,
            reserveBytes,
          })
          return {
            id: m.id,
            created: m.created,
            revision: m.revision,
            objects: m.objects.length,
            bytes: size(m),
            lockMs,
          }
        }
        case 'list':
          return await list(root)
        case 'verify': {
          const m = await verify(root, v.id, tables)
          return { id: m.id, revision: m.revision, bytes: size(m), objects: m.objects.length }
        }
        case 'prune':
          requireSafe(!(v['dry-run'] && v.confirm !== undefined), 'confirmation')
          return await prune(root, Number(v.keep ?? 7), v.confirm)
        case 'check':
          return await check(settings(), root, v.id)
        case 'diagnostics':
          return await diagnostics(settings(), root)
        case 'restore':
          return await recover(settings(), root, v.id, {
            media: env.NDV_RESTORE_ROOT,
            password: env.NDV_RESTORE_PASSWORD,
            retain: v['retain-identity'],
            dbVolume: env.NDV_DB_VOLUME,
          })
        case 'drill':
          return await recover(settings(), root, v.id, {
            media: join(await realpath(tmpdir()), 'ndv-drill-' + randomUUID()),
            password: randomUUID(),
            dbVolume: env.NDV_DB_VOLUME,
            drill: async () => {},
          })
      }
    } catch (e) {
      fail(e)
      return null
    } finally {
      event.durationMs = Math.round(performance.now() - start)
      await log(root, event)
    }
  })
}
function fail(e) {
  process.exitCode = 1
  event.level = 'error'
  event.code =
    e instanceof Failure
      ? e.message
      : ({
          ENOSPC: 'space',
          ENOENT: 'missing',
          EACCES: 'permissions',
          ECONNREFUSED: 'postgres',
          EEXIST: 'exists',
        }[e.code] ?? 'operation_failed')
  event.category = e instanceof Failure ? 'validation' : 'infrastructure'
}
try {
  result = await run()
} catch (e) {
  fail(e)
}
event.durationMs ??= Math.round(performance.now() - start)
const output = { ...event, result }
console.log(
  process.argv.includes('--json')
    ? JSON.stringify(output)
    : event.operation +
        ' · ' +
        event.code +
        ' · ' +
        event.durationMs +
        ' ms · ' +
        event.requestId +
        '\n' +
        JSON.stringify(result ?? {}, null, 2),
)
