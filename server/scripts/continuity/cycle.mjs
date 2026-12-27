import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { capture, tables } from '../backup/snapshot.mjs'
import { prune, log } from '../backup/operations.mjs'
import {
  exclusive,
  exists,
  free,
  list,
  requireSafe,
  size,
  verify,
  Failure,
  distinct,
  privateRoot,
  write,
} from '../backup/vault.mjs'
import { LocalStorage } from '../../src/media/local.ts'
import { atomic, bounded, sync } from './store.mjs'

const filename = (root) => join(root, 'continuity.json')
export async function status(root, storage) {
  const file = filename(root)
  if (!(await exists(file))) return { storage }
  const state = JSON.parse(await bounded(file, 16384))
  requireSafe(state.storage === storage, 'mixed_storage')
  return state
}
export async function rotate(root, storage, execute) {
  const generations = await list(root)
  requireSafe(
    generations.every((g) => !g.invalid && g.storage === storage),
    'mixed_storage',
  )
  const plan = await prune(root, 3)
  if (!execute || !plan.confirmedCopy) return plan
  return prune(root, 3, plan.token)
}
export async function escrow(root, storage, result, pins) {
  if (!pins) return
  distinct(root, pins)
  const path = join(await privateRoot(pins), result.id + '.pin')
  const data = JSON.stringify({ id: result.id, pin: result.pin, storage, created: result.created })
  if (!(await exists(path))) await write(path, data)
  requireSafe((await bounded(path, 1024)) === data, 'escrow')
}
export async function cycle({ config, root, storage, remote, recipient, cleanup = false, pins }) {
  return exclusive(root, async () => {
    const state = await status(root, storage)
    const requestId = randomUUID(),
      start = performance.now()
    const save = () => atomic(filename(root), state)
    const record = async (code) =>
      log(root, {
        requestId,
        at: new Date().toISOString(),
        operation: 'cycle',
        code,
        durationMs: Math.round(performance.now() - start),
      })
    try {
      state.stage = 'capture'
      state.started = new Date().toISOString()
      await save()
      requireSafe((await new LocalStorage(config.media).identity()) === storage, 'binding')
      if (config.production) requireSafe(pins, 'escrow')
      requireSafe((await free(root)) > 128 * 1024 ** 2, 'space')
      const { m } = await capture(config, root)
      requireSafe(m.storage === storage, 'binding')
      await verify(root, m.id, tables)
      const captureMs = performance.now() - start
      Object.assign(state, {
        id: m.id,
        local: m.created,
        bytes: size(m),
        captureMs,
        stage: 'transfer',
      })
      await save()
      const result = await sync(root, remote, m.id, recipient, storage)
      await escrow(root, storage, result, pins)
      Object.assign(state, {
        external: m.created,
        receipt: result,
        verificationFailed: false,
        failed: false,
        stage: 'retention',
      })
      await save()
      if (cleanup) await rotate(root, storage, true)
      state.stage = 'complete'
      state.durationMs = performance.now() - start
      await save()
      await record('ok')
      return state
    } catch (error) {
      state.failed = true
      await save()
      await record(error instanceof Failure ? error.message : 'operation_failed')
      throw error
    }
  })
}
