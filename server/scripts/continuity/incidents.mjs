import { execFile } from 'node:child_process'
import { endpoint } from './probe.mjs'
import { bounded, retry, secretFile } from './store.mjs'
import { requireSafe } from '../backup/vault.mjs'
const minute = 60000
export function evaluate(m, history = [], backup) {
  const active = {}
  function add(code, critical, action) {
    active[code] = { level: critical ? 'Critical' : 'Warning', action }
  }
  const samples = [...history, m].filter((v) => v.at > m.at - 11 * minute && v.at <= m.at)
  function sustained(n, predicate) {
    const series = samples.slice(-n)
    return (
      series.length === n &&
      series.every((v, i) => predicate(v) && (!i || v.at - series[i - 1].at < 100000)) &&
      m.at - series[0].at >= (n - 1) * 50000
    )
  }
  for (const name of ['site', 'api']) {
    if (!(name in m)) continue
    if (m[name]?.tlsError) add('TLS', true, 'Check certificate chain, DNS and Caddy.')
    if (sustained(2, (v) => !v[name]?.ok))
      add(name, true, 'Check edge, readiness and latest release.')
    if (sustained(3, (v) => v[name]?.latency > 1500))
      add(name + ' slow', m[name].latency > 4000, 'Measure TTFB, locks and CPU.')
  }
  const days = m.site?.tlsDays
  if (days != null && days <= 21) add('Certificate', days <= 7, 'Inspect ACME renewal and DNS.')
  if ('postgres' in m) {
    if (!m.postgres) add('PostgreSQL', true, 'Check DB health, binding and recent migrations.')
    else {
      const p = m.postgres
      if (p.connections >= 0.8 * p.capacity || sustained(3, (v) => v.postgres?.waiting > 0))
        add(
          'DB pressure',
          p.connections >= 0.95 * p.capacity,
          'Inspect long transactions and client pools.',
        )
      if (p.wal_bytes > 1024 ** 3)
        add(
          'WAL',
          p.wal_bytes > 2 * 1024 ** 3,
          'Check replication slots and checkpoints. Never remove WAL.',
        )
    }
    if (!m.media) add('Media', true, 'Check mounted UUID. Stop publications.')
    if (!m.host) add('Host metrics', false, 'Check procfs access.')
    if (sustained(5, (v) => v.host?.cpu >= 95))
      add('CPU', true, 'Pause optional tasks and inspect load.')
    else if (sustained(10, (v) => v.host?.cpu >= 80)) add('CPU', false, 'Check load and schedule.')
    if (sustained(3, (v) => v.host?.ram >= 80))
      add(
        'RAM',
        sustained(3, (v) => v.host?.ram >= 90),
        'Check memory limits, swap and OOM.',
      )
    for (const name of ['diskMedia', 'diskDB', 'diskVault']) {
      const d = m[name]
      if (!d || d.used >= 75 || d.inodes >= 75 || d.free < 512 * 1024 ** 2)
        add(
          name,
          !d || d.used >= 90 || d.inodes >= 90 || d.free < 512 * 1024 ** 2,
          'Check free space and inodes. Protect verified backups.',
        )
    }
  }
  if ('deploy' in m && (!m.deploy || sustained(10, (v) => v.deploy?.pending)))
    add('Deployment', true, 'Review journal and deployment status before another operation.')
  if ('docker' in m) {
    if (!m.docker) add('Docker', true, 'Check engine and inspect permissions.')
    else {
      const { services, requests, errors } = m.docker
      for (const [i, s] of services.entries()) {
        if (!s.running || s.oom || !s.healthy)
          add('Container ' + i, true, 'Check health, OOM and release.')
        const delta =
          s.restarts -
          (samples.find((v) => v.at >= m.at - 10 * minute)?.docker?.services[i]?.restarts ??
            s.restarts)
        if (delta >= 2) add('Restarts ' + i, delta >= 5, 'Inspect crash loop and resource limits.')
      }
      if (requests >= 100 && errors / requests >= 0.01)
        add('HTTP 5xx', errors / requests >= 0.05, 'Check API errors and PostgreSQL.')
    }
  }
  for (const name of ['weekly', 'diagnose'])
    if (m.failed?.includes(name))
      add(name, true, 'Check the failed systemd job and protected generation.')
  if (backup) {
    for (const [key, w, c] of [
      ['local', 26, 36],
      ['external', 26, 36],
      ['drill', 192, 240],
    ]) {
      const age = (m.at - Date.parse(backup[key])) / 3600000
      if (!Number.isFinite(age) || age < 0 || age >= w)
        add(
          key + ' overdue',
          !Number.isFinite(age) || age < 0 || age >= c,
          'Check timer, last good copy and free space.',
        )
    }
    if (backup.transferError || backup.verificationFailed || m.failed?.includes('send'))
      add(
        'External transfer',
        true,
        'Check provider, pending generation and receipt mount. Retry send.',
      )
    if (backup.space?.low)
      add(
        'Backup space',
        !!backup.localError,
        'Check capacity and reserve. Protect verified backups.',
      )
    if (
      (backup.failed && !backup.transferError && !backup.verificationFailed) ||
      backup.localError ||
      backup.rotationError ||
      m.failed?.includes('cycle')
    )
      add('Backup failed', true, 'Check backup status. Suspend pruning and retry delivery.')
  }
  return active
}
export async function notify(path, message) {
  const channel = JSON.parse(await bounded(await secretFile(path), 16384))
  if (channel.email) {
    requireSafe(/^[a-zA-Z0-9._+%-]+@[a-zA-Z0-9.-]+$/.test(channel.email), 'mail')
    return new Promise((resolve, reject) => {
      const p = execFile(
        '/usr/sbin/sendmail',
        ['-i', '--', channel.email],
        { timeout: 6000 },
        (e) => (e ? reject(e) : resolve()),
      )
      p.stdin.on('error', () => {})
      p.stdin.end('To: ' + channel.email + '\nSubject: NeuroDreamsVerse operations\n\n' + message)
    })
  }
  const url = channel.token
    ? new URL('https://api.telegram.org/bot' + channel.token + '/sendMessage')
    : endpoint(channel.webhook)
  const response = await fetch(url, {
    method: 'POST',
    redirect: 'error',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: message, ...(channel.token && { chat_id: channel.chat }) }),
    signal: AbortSignal.timeout(4500),
  })
  requireSafe(
    response.ok && (!channel.token || (await response.json()).ok === true),
    'notification',
  )
  if (!response.bodyUsed) await response.body?.cancel()
}
// One pending summary per fixed evaluate() code, even across a long series of flaps.
// The first timestamp, counts and durations survive compaction and process restarts.
function pending(at, since) {
  return { at, since, changes: 0, critical: 0, recovered: 0, closedMs: 0 }
}
function observe(prior, level, at) {
  // Older health.json retained only the last acknowledged level and a retry deadline.
  // Never infer that an unacknowledged historical transition was harmless.
  const row = prior ?? { level: 'Recovery' }
  if (!row.level) {
    row.level = row.sent ?? 'Unknown'
    if (row.retry)
      row.pending = { ...pending(row.since, row.since), retry: row.retry, legacy: true }
    delete row.sent
    delete row.retry
  }
  if (row.level === level) return row
  if (row.level === 'Recovery') row.since = at
  row.level = level
  const p = (row.pending ??= pending(at, row.since))
  p.changes++
  if (level === 'Critical') p.critical++
  if (level === 'Recovery') {
    p.recovered++
    p.lastEnd = at
    p.lastMs = Math.max(0, at - row.since)
    p.closedMs += p.lastMs
  }
  return row
}
function duration(ms) {
  const seconds = Math.round(ms / 1000)
  return Math.floor(seconds / 60) + ' min' + (seconds % 60 ? ' ' + (seconds % 60) + ' s' : '')
}
function describe(key, { level, since, pending: p }, at, current) {
  const age = level === 'Recovery' ? p.lastMs : Math.max(0, at - since)
  const lines = [level + ' · ' + key + ' · ' + duration(age)]
  if (p.legacy) lines.push('Previous delivery unconfirmed. Check the incident log.')
  if (p.changes > 1 || p.retry || p.legacy) {
    lines.push(
      'Since ' +
        new Date(p.since).toISOString() +
        ' · changes ' +
        p.changes +
        (p.critical ? ' · Critical ' + p.critical : '') +
        ' · recoveries ' +
        p.recovered,
    )
    if (p.recovered)
      lines.push(
        'Last recovery ' +
          new Date(p.lastEnd).toISOString() +
          ' after ' +
          duration(p.lastMs) +
          ' · total closed ' +
          duration(p.closedMs),
      )
  }
  lines.push(current?.action ?? 'Confirm normal operation.')
  return lines.join('\n')
}
// Persist the cooldown and unacknowledged batch BEFORE network I/O. Only a
// successful transport response permits removing pending transitions.
export async function dispatch(old, active, at, send, save) {
  const state = structuredClone(old)
  const queued = []
  let retryAt = 0
  const keys = new Set([...Object.keys(old), ...Object.keys(active)])
  // evaluate emits at most 41 distinct codes including all eight Docker slots.
  // Fail visibly with the previous queue intact on schema drift, never evict a code.
  requireSafe(keys.size <= 64, 'alert_capacity')
  for (const key of keys) {
    const row = observe(state[key], active[key]?.level ?? 'Recovery', at)
    state[key] = row
    if (!row.pending) continue
    retryAt = Math.max(retryAt, row.pending.retry ?? 0)
    queued.push(key)
  }
  async function commit(sent) {
    const result = { state, sent, deliveryFailed: queued.length > sent }
    if (save) await save(result)
    return result
  }
  if (!queued.length || retryAt > at) return commit(0)
  // Drain oldest summaries first, prioritising Critical for ties. One bounded
  // message per tick keeps retry time below the service deadline.
  queued.sort((a, b) => {
    const x = state[a].pending,
      y = state[b].pending
    return x.at - y.at || Number(!!y.critical) - Number(!!x.critical)
  })
  let message = 'NeuroDreamsVerse\n'
  const batch = []
  for (const key of queued) {
    const text = describe(key, state[key], at, active[key])
    const next = message + (batch.length ? '\n\n' : '') + text
    if (next.length > 3900) break
    message = next
    batch.push(key)
    state[key].pending.retry = at + 2 * minute
  }
  requireSafe(batch.length, 'alert_size')
  const inFlight = await commit(0)
  try {
    await retry(() => send(message))
  } catch {
    return inFlight
  }
  for (const key of batch) {
    if (state[key].level === 'Recovery') delete state[key]
    else delete state[key].pending
  }
  return commit(batch.length)
}
