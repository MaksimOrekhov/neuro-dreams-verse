import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { link, unlink } from 'node:fs/promises'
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
  idPattern,
  write,
} from '../backup/vault.mjs'
import { LocalStorage } from '../../src/media/local.ts'
import { atomic, bounded, flush, sync, history } from './store.mjs'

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
  requireSafe(idPattern.test(result.id), 'escrow')
  const path = join(await privateRoot(pins), result.id + '.pin')
  const temp = join(pins, '.' + result.id + '.pin.tmp')
  const data = JSON.stringify({ id: result.id, pin: result.pin, storage, created: result.created })
  // A hard link publishes a fully synced pin without replacing an earlier one.
  // Only the private staging name is ever removed, including after a crash.
  const prior = await exists(temp)
  if (prior) {
    const saved = await exists(path)
    requireSafe(
      prior.isFile() &&
        (prior.nlink === 1 ||
          (saved?.isFile() && prior.dev === saved.dev && prior.ino === saved.ino)),
      'escrow',
    )
    await unlink(temp)
  }
  if (!(await exists(path))) {
    await write(temp, data)
    await link(temp, path)
    await flush(pins)
    await unlink(temp)
  }
  await flush(pins)
  requireSafe((await bounded(path, 1024)) === data, 'escrow')
}
// A manual transfer may select a generation other than the latest capture.
// Keep that choice across a restart without promoting it to a confirmed point.
export async function synchronize(root, state, remote, id, recipient, pins) {
  const { storage } = state
  const unfinished = state.manual ?? (state.stage === 'transfer' ? state.id : undefined)
  requireSafe(!unfinished || id === unfinished, 'pending_transfer')
  if (!unfinished && !(await history(root, storage)).some((r) => r.index.id === id)) {
    requireSafe(recipient && (await verify(root, id, tables)).storage === storage, 'binding')
    state.manual = id
    state.manualStarted = new Date().toISOString()
    await atomic(filename(root), state)
  }
  let result
  try {
    result = await sync(root, remote, id, recipient, storage)
    await escrow(root, storage, result, pins)
  } catch (error) {
    if (state.receipt?.id === id) state.verificationFailed = true
    if (state.manual) state.manualFailed = true
    await atomic(filename(root), state)
    throw error
  }
  delete state.manual
  delete state.manualStarted
  delete state.manualFailed
  if (!state.external || state.external <= result.created) {
    Object.assign(state, { receipt: result, external: result.created, verificationFailed: false })
    if (!state.id || state.local <= result.created)
      Object.assign(state, { id, local: result.created })
    if (state.id === id) Object.assign(state, { stage: 'complete', failed: false })
  }
  await atomic(filename(root), state)
  return result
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
      requireSafe((await new LocalStorage(config.media).identity()) === storage, 'binding')
      if (config.production) requireSafe(pins, 'escrow')
      // Reconcile the previous transfer, including a crash between its local
      // receipt, off-host pin and state update. Still take today's fresh snapshot.
      if (state.manual || (state.stage === 'transfer' && state.id))
        await synchronize(root, state, remote, state.manual ?? state.id, recipient, pins)
      state.stage = 'capture'
      state.started = new Date().toISOString()
      await save()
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
