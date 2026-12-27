import { join } from 'node:path'
import { readdir } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { privateRoot, exclusive, exists, requireSafe, distinct, list } from '../backup/vault.mjs'
import { log } from '../backup/operations.mjs'
import { settings } from '../../src/bootstrap.ts'
import { status } from './cycle.mjs'
import { collect } from './probe.mjs'
import { evaluate, dispatch, notify } from './incidents.mjs'
import { atomic, bounded } from './store.mjs'

export async function summary(root, storage) {
  const s = await status(root, storage)
  const all = await list(root)
  const selected = all.filter((g) => g.storage === storage)
  const drill = selected
    .map((g) => g.drilled)
    .filter(Boolean)
    .sort()
    .at(-1)
  return {
    local: selected.some((g) => g.id === s.id) ? s.local : null,
    external: s.verificationFailed ? null : s.external,
    drill,
    failed:
      !!s.failed ||
      !!s.manualFailed ||
      !!(s.manual && Date.now() - Date.parse(s.manualStarted) > 45 * 60000) ||
      !!(
        (await readdir(root)).some((name) => name.startsWith('.pending-')) &&
        !s.manual &&
        s.stage !== 'transfer'
      ) ||
      !!s.verificationFailed ||
      all.length !== selected.length ||
      !!(s.started && s.stage !== 'complete' && Date.now() - Date.parse(s.started) > 45 * 60000),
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
