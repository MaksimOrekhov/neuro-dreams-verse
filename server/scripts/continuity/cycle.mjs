import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { link, unlink } from 'node:fs/promises'
import { capture, tables } from '../backup/snapshot.mjs'
import { prune, log } from '../backup/operations.mjs'
import {
  exclusive,
  exists,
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
import { atomic, bounded, flush, sync, history, reclaimDelivery } from './store.mjs'

const filename = (root) => join(root, 'continuity.json')
export async function status(root, storage) {
  const file = filename(root)
  if (!(await exists(file))) return { storage, pending: [] }
  const state = JSON.parse(await bounded(file, 16384))
  requireSafe(state.storage === storage, 'mixed_storage')
  // Upgrade unfinished R2 transfers before capture changes the local id.
  state.active ??= state.manual ?? (state.stage === 'transfer' ? state.id : undefined)
  state.pending ??= state.active ? [state.active] : []
  if (state.pending.length)
    state.pendingSince ??= state.manualStarted ?? state.started ?? state.local
  requireSafe(
    Array.isArray(state.pending) &&
      state.pending.length <= 2 &&
      state.pending.every((id) => idPattern.test(id)) &&
      (!state.active || state.pending[0] === state.active) &&
      (!state.manual || state.manual === state.active),
    'invalid_queue',
  )
  return state
}
export async function rotate(root, storage, execute, scheduled = false) {
  const generations = await list(root)
  requireSafe(
    generations.every((g) => !g.invalid && g.storage === storage),
    'mixed_storage',
  )
  const plan = await prune(root, 3, undefined, scheduled)
  if (!execute || !plan.confirmedCopy) return plan
  return prune(root, 3, plan.token, scheduled)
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

// Persistent timer catch-up and delayed mounts may start outside the calendar.
export function inCaptureWindow(date) {
  const utc = date.getUTCHours() * 60 + date.getUTCMinutes()
  return (utc >= 108 && utc < 165) || (date.getUTCDay() === 0 && utc >= 228 && utc < 360)
}
const stamp = (now) => new Date(now()).toISOString()
const code = (error) =>
  error instanceof Failure
    ? error.message
    : ({ ENOSPC: 'space', EDQUOT: 'space', ENOENT: 'missing', EACCES: 'permissions' }[error.code] ??
      'operation_failed')

// At most one immutable in-flight selection plus one replaceable latest snapshot.
// All mutations run under the vault lock. A retry never changes the active ID.
export async function synchronize(root, state, remote, id, recipient, pins, now = Date.now) {
  const { storage } = state
  const save = () => atomic(filename(root), state)
  requireSafe(!state.active || id === state.active, 'pending_transfer')
  let result
  const queued = state.pending.includes(id)
  let known = false
  try {
    known =
      !state.active && !queued && (await history(root, storage)).some((r) => r.index.id === id)
    if (!state.active && !known) {
      if (!queued) {
        requireSafe((await verify(root, id, tables)).storage === storage, 'binding')
        requireSafe(recipient, 'recipient')
        state.manual = id
        state.manualStarted = stamp(now)
        state.pending.unshift(id)
      }
      state.active = id
      state.pendingSince ??= stamp(now)
      state.stage = 'transfer'
      await save()
    }
    if (!known) {
      try {
        requireSafe((await verify(root, id, tables)).storage === storage, 'binding')
        if (state.id === id) delete state.integrityError
      } catch (error) {
        if (state.id === id) state.integrityError = code(error)
        throw error
      }
    }
    const target = typeof remote === 'function' ? await remote() : remote
    requireSafe(target, 'configure_remote')
    result = await sync(root, target, id, recipient, storage)
    await escrow(root, storage, result, pins)
  } catch (error) {
    if (state.receipt?.id === id) state.verificationFailed = true
    if (state.manual) state.manualFailed = true
    if (!known && (queued || state.active === id)) {
      state.failed = true
      state.transferError = code(error)
      state.attempts = Math.min(5, (state.attempts ?? 0) + 1)
      state.retryAt = new Date(now() + 900000 * 2 ** (state.attempts - 1)).toISOString()
    }
    await save()
    throw error
  }
  if (!known) {
    state.pending.shift()
    for (const k of [
      'active',
      'manual',
      'manualStarted',
      'manualFailed',
      'transferError',
      'retryAt',
      'attempts',
    ])
      delete state[k]
    state.pendingSince = state.pending.length ? state.queuedAt : undefined
    state.stage = state.pending.length ? 'queued' : 'complete'
    state.failed = !!state.localError
  }
  if (!state.external || state.external <= result.created) {
    Object.assign(state, { receipt: result, external: result.created, verificationFailed: false })
    if (!state.id || state.local <= result.created)
      Object.assign(state, { id, local: result.created })
  }
  await save()
  return result
}

export async function drain(root, state, remote, recipient, pins, now = Date.now) {
  const completed = []
  while (state.pending.length) {
    completed.push(await synchronize(root, state, remote, state.pending[0], recipient, pins, now))
  }
  return completed
}

export async function cycle({
  config,
  root,
  storage,
  remote,
  recipient,
  cleanup = false,
  pins,
  localOnly = false,
  now = Date.now,
  dbVolume,
}) {
  return exclusive(root, async () => {
    const state = await status(root, storage)
    const requestId = randomUUID(),
      start = performance.now()
    const save = () => atomic(filename(root), state)
    const record = (result) =>
      log(root, {
        requestId,
        at: stamp(now),
        operation: 'cycle',
        code: result,
        durationMs: Math.round(performance.now() - start),
      })
    // A previous killed readback can occupy a full extra generation.
    try {
      await reclaimDelivery(root)
      delete state.scratchError
    } catch (error) {
      state.scratchError = code(error)
    }
    state.stage = 'capture'
    state.started = stamp(now)
    await save()
    try {
      requireSafe((await new LocalStorage(config.media).identity()) === storage, 'binding')
      const { m } = await capture(config, root, {
        dbVolume,
        onSpace: (report) => {
          state.space = report
        },
      })
      requireSafe(m.storage === storage, 'binding')
      await verify(root, m.id, tables)
      if (state.pending.length && state.pending.at(-1) !== state.active)
        state.coalesced = (state.coalesced ?? 0) + 1
      state.pending = state.active ? [state.active, m.id] : [m.id]
      state.queuedAt = stamp(now)
      state.pendingSince ??= state.queuedAt
      Object.assign(state, {
        id: m.id,
        local: m.created,
        bytes: size(m),
        captureMs: performance.now() - start,
        stage: 'queued',
        failed: !!state.transferError,
      })
      delete state.localError
      delete state.integrityError
      await save()
    } catch (error) {
      state.localError = code(error)
      state.failed = true
      await save()
      await record(state.localError)
      throw error
    }
    // Local retention also runs during outages. Never let a cleanup problem
    // prevent an attempted upload of the newly verified snapshot.
    let rotationError
    if (cleanup) {
      try {
        const plan = await rotate(root, storage, true, true)
        state.rotationDeferred = !plan.confirmedCopy
        delete state.rotationError
      } catch (error) {
        rotationError = error
        state.rotationError = code(error)
      }
      await save()
    }
    try {
      if (!localOnly) {
        const connect = async () => {
          if (config.production) requireSafe(pins, 'escrow')
          return typeof remote === 'function' ? remote() : remote
        }
        await drain(root, state, connect, recipient, pins, now)
      }
      if (rotationError) throw rotationError
      state.durationMs = performance.now() - start
      await save()
      await record(localOnly ? 'local_ok' : 'ok')
      return state
    } catch (error) {
      await record(code(error))
      throw error
    }
  })
}
