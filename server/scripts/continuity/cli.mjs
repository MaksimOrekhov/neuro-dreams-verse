import { parseArgs } from 'node:util'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import { settings } from '../../src/bootstrap.ts'
import { locked, readState } from '../../../scripts/deploy-state.mjs'
import {
  privateRoot,
  requireSafe,
  distinct,
  exclusive,
  exists,
  Failure,
  verify,
  write,
  list,
} from '../backup/vault.mjs'
import { recover } from '../backup/restore.mjs'
import { tables } from '../backup/snapshot.mjs'
import { diagnostics } from '../backup/operations.mjs'
import { watch, summary } from './watch.mjs'
import { retire } from './retention.mjs'
import {
  history,
  pin,
  transport,
  scratch,
  retrieve,
  validateRemote,
  atomic,
  bounded,
} from './store.mjs'
import { status, cycle, synchronize, drain, inCaptureWindow } from './cycle.mjs'
const env = process.env
const operation = process.argv[2]
const start = performance.now()
const commands = {
  status: [],
  cycle: [],
  local: [],
  send: [],
  sync: ['id'],
  'remote-verify': ['id'],
  'remote-drill': ['id', 'pin'],
  fetch: ['id', 'pin'],
  'remote-prune': ['confirm', 'dry-run'],
  weekly: [],
  diagnose: [],
  check: [],
  tick: [],
  observe: [],
  'monitor-status': [],
  'test-alert': [],
  report: [],
}
async function run() {
  requireSafe(Object.hasOwn(commands, operation), 'command')
  const { values: v } = parseArgs({
    args: process.argv.slice(3),
    options: Object.fromEntries(
      [...commands[operation], 'json'].map((k) => [
        k,
        { type: ['dry-run', 'json'].includes(k) ? 'boolean' : 'string' },
      ]),
    ),
  })
  if (['check', 'tick', 'observe', 'monitor-status', 'test-alert', 'report'].includes(operation))
    return watch(operation, env)
  requireSafe(
    z.uuid().safeParse(env.NDV_STORAGE_UUID).success && env.NDV_BACKUP_ROOT,
    'configure_storage_uuid_and_vault',
  )
  const storage = env.NDV_STORAGE_UUID
  const root = await privateRoot(env.NDV_BACKUP_ROOT)
  if (env.NDV_MEDIA_ROOT) distinct(root, env.NDV_MEDIA_ROOT)
  if (operation === 'status')
    return { ...(await summary(root, storage)), receipt: (await status(root, storage)).receipt }
  if (operation === 'diagnose') {
    const health = await diagnostics(settings(), root)
    requireSafe(health.media && health.postgres && health.migrations, 'diagnostics')
    return health
  }
  const connect = () => {
    requireSafe(env.NDV_REMOTE_CONFIG && env.NDV_REMOTE, 'configure_remote')
    return transport(env.NDV_REMOTE_CONFIG, env.NDV_REMOTE)
  }
  if (operation === 'cycle' || operation === 'local') {
    const host = env.NDV_HOST_SAMPLE ? JSON.parse(env.NDV_HOST_SAMPLE) : null
    const act = async () => {
      if (host)
        requireSafe(
          host.mode === operation && host.deploy?.active && !host.deploy.pending,
          'deploy_pending',
        )
      else if (env.NDV_DEPLOY_DIR) {
        const journal = await readState(join(env.NDV_DEPLOY_DIR, 'releases'))
        requireSafe(journal.active && !journal.pending, 'deploy_pending')
      }
      return cycle({
        root,
        storage,
        remote: connect,
        localOnly: operation === 'local',
        dbVolume: env.NDV_DB_VOLUME,
        config: settings(),
        recipient: env.NDV_RECIPIENT,
        pins: env.NDV_PIN_ROOT,
        cleanup: true,
      })
    }
    if (env.NODE_ENV === 'production') requireSafe(host || env.NDV_DEPLOY_DIR, 'deploy_lock')
    return !host && env.NDV_DEPLOY_DIR ? locked(env.NDV_DEPLOY_DIR, act) : act()
  }
  if (operation === 'send' && inCaptureWindow(new Date())) return { queue: 'capture_window' }
  return exclusive(root, async () => {
    const state = await status(root, storage)
    async function drill(dir, id) {
      const m = await verify(dir, id, tables)
      requireSafe(
        m.storage === storage &&
          env.NDV_DRILL_CLUSTER === 'dedicated' &&
          env.PGHOST === '127.0.0.1' &&
          env.PGDATABASE === 'ndv_test',
        'drill_target',
      )
      return scratch(await privateRoot(env.NDV_DRILL_ROOT), async (temp) => {
        const result = await recover(settings(), dir, id, {
          dbVolume: env.NDV_DB_VOLUME,
          media: join(temp, 'media'),
          password: randomUUID(),
          drill: async () => {},
        })
        return { id, revision: result.revision, objects: result.objects }
      })
    }
    if (operation === 'weekly') {
      const items = await list(root)
      const id = [state.id, state.receipt?.id].find((key) =>
        items.some((g) => g.storage === storage && g.id === key),
      )
      requireSafe(id, 'no_verified_generation')
      return drill(root, id)
    }
    if (operation === 'send' || (operation === 'sync' && !v.id && state.pending.length)) {
      if (!state.pending.length) return { queue: 'idle' }
      if (operation === 'send' && Date.parse(state.retryAt) > Date.now())
        return { queue: 'backoff', retryAt: state.retryAt }
      const target = () => {
        if (env.NODE_ENV === 'production' || operation === 'send')
          requireSafe(env.NDV_PIN_ROOT, 'escrow')
        return connect()
      }
      return (await drain(root, state, target, env.NDV_RECIPIENT, env.NDV_PIN_ROOT)).at(-1)
    }
    const remote = await connect()
    if (operation === 'fetch') {
      requireSafe(v.id && v.pin && env.NDV_IDENTITY_FILE, 'require_id_pin_and_identity_file')
      return retrieve(root, remote, v.id, v.pin, env.NDV_IDENTITY_FILE, storage)
    }
    if (operation === 'remote-prune') {
      requireSafe(!(v.confirm !== undefined && v['dry-run']), 'confirmation')
      if (v.confirm !== undefined)
        requireSafe(
          env.NDV_CUSTODIAN === 'writer-paused' &&
            !state.failed &&
            !state.verificationFailed &&
            !state.manual &&
            !state.pending.length &&
            state.stage !== 'transfer',
          'custodian',
        )
      return retire(root, remote, storage, v.confirm)
    }
    if (operation === 'sync') {
      const id =
        v.id ??
        state.manual ??
        state.id ??
        (await list(root)).find((g) => g.storage === storage)?.id
      requireSafe(id, 'missing')
      if (env.NODE_ENV === 'production') requireSafe(env.NDV_PIN_ROOT, 'escrow')
      return synchronize(root, state, remote, id, env.NDV_RECIPIENT, env.NDV_PIN_ROOT)
    }
    const records = await history(root, storage)
    const record = v.id ? records.find((r) => r.index.id === v.id) : records[0]
    requireSafe(record, 'missing_receipt')
    if (operation === 'remote-drill') {
      requireSafe(v.pin === pin(record), 'receipt_mismatch')
      return scratch(root, async (blank) => {
        const id = record.index.id
        await retrieve(blank, remote, id, v.pin, env.NDV_IDENTITY_FILE, storage)
        const result = await drill(blank, id)
        const path = join(root, id + '.proof')
        if (!(await exists(path))) await write(path, v.pin)
        requireSafe((await bounded(path, 128)) === v.pin, 'drill_binding')
        await atomic(join(root, 'latest-drill.json'), { id, pin: v.pin, storage })
        return result
      })
    }
    try {
      const checked = await scratch(root, (dir) => validateRemote(remote, dir, record))
      if (state.receipt?.id === checked.id) {
        state.receipt.verified = checked.verified
        state.verificationFailed = false
        await atomic(join(root, 'continuity.json'), state)
      }
      return checked
    } catch (error) {
      if (state.receipt?.id === record.index.id) {
        state.verificationFailed = true
        await atomic(join(root, 'continuity.json'), state)
      }
      throw error
    }
  })
}
const output = {
  requestId: randomUUID(),
  operation: Object.hasOwn(commands, operation) ? operation : 'unknown',
  code: 'ok',
}
try {
  output.result = await run()
  if (
    output.result.deliveryFailed ||
    (operation === 'status' && output.result.failed) ||
    output.result.stale ||
    (typeof output.result.active === 'object' && Object.keys(output.result.active ?? {}).length) ||
    Object.keys(output.result.incidents ?? {}).length
  ) {
    output.code = 'attention'
    process.exitCode = 2
  }
} catch (e) {
  output.code =
    e instanceof Failure
      ? e.message
      : ({ ENOENT: 'missing', EACCES: 'permissions', ENOSPC: 'space', ECONNREFUSED: 'unavailable' }[
          e.code
        ] ?? 'operation_failed')
  process.exitCode = 1
}
output.durationMs = Math.round(performance.now() - start)
console.log(
  process.argv.includes('--json')
    ? JSON.stringify(output)
    : output.operation +
        ' · ' +
        output.code +
        ' · ' +
        output.durationMs +
        ' ms\n' +
        JSON.stringify(output.result ?? {}, null, 2),
)
