import { join } from 'node:path'
import { readdir } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import {
  privateRoot,
  free,
  exclusive,
  exists,
  requireSafe,
  distinct,
  list,
} from '../backup/vault.mjs'
import { log } from '../backup/operations.mjs'
import { settings } from '../../src/bootstrap.ts'
import { status } from './cycle.mjs'
import { collect } from './probe.mjs'
import { evaluate, dispatch, notify } from './incidents.mjs'
import { atomic, bounded } from './store.mjs'

async function footprint(dir, depth = 0) {
  let total = 0
  for (const name of await readdir(dir)) {
    const path = join(dir, name)
    const item = await exists(path)
    if (item?.isFile()) total += item.size
    else if (item?.isDirectory() && depth < 8) total += await footprint(path, depth + 1)
  }
  return total
}

export async function summary(root, storage) {
  const s = await status(root, storage)
  const all = await list(root)
  const selected = all.filter((g) => g.storage === storage)
  const drill = selected
    .map((g) => g.drilled)
    .filter(Boolean)
    .sort()
    .at(-1)
  const local = selected.some((g) => g.id === s.id) ? s.local : null
  const external = s.verificationFailed ? null : s.external
  const age = (date) => (date ? Math.floor((Date.now() - Date.parse(date)) / 1000) : null)
  const seconds = age(s.pendingSince)
  const names = await readdir(root)
  let stagingBytes = 0,
    temporaryBytes = 0
  for (const name of names) {
    if (!/^\.(pending|transfer|partial)-/.test(name)) continue
    const path = join(root, name)
    if (!(await exists(path))?.isDirectory()) continue
    const bytes = await footprint(path).catch((e) => {
      if (e.code !== 'ENOENT') throw e
      return 0
    })
    if (name.startsWith('.pending-')) stagingBytes += bytes
    else temporaryBytes += bytes
  }
  const transferError = s.transferError || (seconds > 45 * 60 ? 'stalled' : null)
  const generationsBytes = selected.reduce((sum, g) => sum + g.bytes, 0)
  const vaultFree = await free(root)
  return {
    local,
    external,
    localId: s.id,
    externalId: s.receipt?.id,
    localAgeSeconds: age(local),
    externalAgeSeconds: age(external),
    localHealth:
      local && !s.integrityError && !s.localError && age(local) >= 0 && age(local) < 26 * 3600
        ? 'Healthy'
        : 'Degraded',
    externalHealth:
      external && !transferError && age(external) >= 0 && age(external) < 26 * 3600
        ? 'Healthy'
        : 'Degraded',
    pending: s.pending,
    pendingCount: s.pending.length,
    pendingSince: s.pendingSince,
    oldestSeconds: seconds,
    queue: transferError ? 'degraded' : s.active ? 'sending' : s.pending.length ? 'queued' : 'idle',
    pendingBytes:
      stagingBytes + selected.reduce((sum, g) => sum + (s.pending.includes(g.id) ? g.bytes : 0), 0),
    stagingBytes,
    temporaryBytes,
    generationsBytes,
    rotationDeferred: s.rotationDeferred,
    scratchError: s.scratchError,
    space: { ...s.space, vaultFree, low: s.space?.low || vaultFree < 512 * 1024 ** 2 },
    transferError,
    verificationFailed: !!s.verificationFailed,
    localError: s.localError ?? s.integrityError,
    rotationError: s.rotationError,
    retryAt: s.retryAt,
    lastError:
      s.localError ??
      transferError ??
      s.rotationError ??
      (s.verificationFailed ? 'verification' : null),
    coalesced: s.coalesced ?? 0,
    drill,
    failed:
      !!s.scratchError ||
      !!s.failed ||
      !!transferError ||
      !!s.rotationError ||
      !!s.manualFailed ||
      !!(s.manual && Date.now() - Date.parse(s.manualStarted) > 45 * 60000) ||
      !!names.some((name) => name.startsWith('.pending-') && name !== '.pending-' + s.active) ||
      !!s.verificationFailed ||
      all.length !== selected.length ||
      !!(s.started && s.stage === 'capture' && Date.now() - Date.parse(s.started) > 45 * 60000),
    stage: s.stage,
    bytes: s.bytes,
    durationMs: s.durationMs,
    latestVerified: s.receipt?.verified,
    generations: selected.length,
  }
}

export async function watch(action, env) {
  const root = await privateRoot(env.NDV_MONITOR_ROOT)
  const file = join(root, 'health.json')
  const read = async () =>
    (await exists(file))
      ? JSON.parse(await bounded(file, 512 * 1024))
      : { samples: [], incidents: {} }
  if (action === 'test-alert') {
    const result = await dispatch(
      {},
      { Test: { level: 'Warning', action: 'Test only. Confirm receipt.' } },
      Date.now(),
      (text) => notify(env.NDV_ALERT_FILE, text),
    )
    requireSafe(result.sent === 1, 'notification')
    return { sent: true }
  }
  if (action === 'report' || action === 'monitor-status') {
    const state = await read()
    return {
      sample: state.samples.at(-1),
      backup: state.backup,
      incidents: state.incidents,
      deliveryFailed: state.deliveryFailed,
      stale: !state.samples.length || Date.now() - state.samples.at(-1).at > 3 * 60000,
    }
  }
  return exclusive(root, async () => {
    const state = await read()
    const external = action === 'observe'
    const options = { url: env.NDV_SITE_URL, ready: env.NDV_READY_URL }
    if (!external) {
      requireSafe(options.ready && env.NDV_DB_VOLUME && env.NDV_STORAGE_UUID, 'configuration')
      distinct(root, env.NDV_BACKUP_ROOT)
      const config = settings(env)
      distinct(root, config.media)
      Object.assign(options, {
        config,
        storage: env.NDV_STORAGE_UUID,
        names: env.NDV_CONTAINERS?.split(','),
        deployment: env.NDV_DEPLOY_DIR,
        paths: {
          diskMedia: config.media,
          diskDB: env.NDV_DB_VOLUME,
          diskVault: env.NDV_BACKUP_ROOT,
        },
      })
      if (action === 'check' || !state.checked || Date.now() - state.checked >= 15 * 60000) {
        try {
          state.backup = await summary(await privateRoot(env.NDV_BACKUP_ROOT), env.NDV_STORAGE_UUID)
        } catch {
          state.backup = { failed: true }
        }
        state.checked = Date.now()
      }
    }
    const sample = await collect(options, state.samples.at(-1))
    if (!external && env.NDV_HOST_SAMPLE) {
      const { mode, deploy, docker, failed } = JSON.parse(env.NDV_HOST_SAMPLE)
      requireSafe(mode === 'tick', 'host')
      Object.assign(sample, { deploy, docker, failed })
    }
    const active = evaluate(sample, state.samples, external ? undefined : state.backup)
    state.samples = [...state.samples.slice(-11), sample]
    const result = await dispatch(
      state.incidents,
      active,
      sample.at,
      (text) => notify(env.NDV_ALERT_FILE, text),
      async ({ state: incidents, deliveryFailed }) => {
        state.incidents = incidents
        state.deliveryFailed = deliveryFailed
        await atomic(file, state)
      },
    )
    await log(root, {
      at: new Date(sample.at).toISOString(),
      requestId: randomUUID(),
      operation: action,
      open: Object.keys(active),
      sent: result.sent,
      deliveryFailed: state.deliveryFailed,
    })
    return { sample, backup: state.backup, active, deliveryFailed: state.deliveryFailed }
  })
}
