import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { createServer as tls } from 'node:https'
import { readFile, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { write, digest, privateRoot } from '../backup/vault.mjs'
import { plan } from './retention.mjs'
import { evaluate, dispatch, notify } from './incidents.mjs'
import { probe, collect, endpoint } from './probe.mjs'
const now = Date.now()
const ok = { ok: true, latency: 20 }
const ago = (h) => new Date(now - 3600000 * h).toISOString()
const full = {
  at: now,
  site: ok,
  api: ok,
  host: { cpu: 96, ram: 82 },
  media: true,
  postgres: { connections: 8, capacity: 40 },
  diskMedia: {},
  diskDB: {},
  diskVault: {},
}
test('CPU and memory need sustained pressure, stale copies and error rates escalate', () => {
  const history = Array.from({ length: 9 }, (_, i) => ({ ...full, at: now - (9 - i) * 60000 }))
  assert.deepEqual(evaluate(full), {})
  assert.equal(evaluate(full, history).CPU.level, 'Critical')
  assert.equal(evaluate({ ...full, host: { cpu: 85 } }, history).CPU.level, 'Warning')
  assert.equal(evaluate(full, history).RAM.level, 'Warning')
  assert.equal(evaluate(full, history.slice(0, 4)).CPU, undefined)
  const state = evaluate(
    {
      ...full,
      docker: {
        services: [{ running: true, healthy: true, oom: true, restarts: 7 }],
        requests: 100,
        errors: 5,
      },
      diskVault: { inodes: 91 },
      deploy: { pending: true },
    },
    history.map((v) => ({
      ...v,
      docker: { services: [{ restarts: 0 }] },
      deploy: { pending: true },
    })),
    { local: ago(26), external: ago(36), drill: ago(200) },
  )
  for (const name of [
    'HTTP 5xx',
    'Restarts 0',
    'Container 0',
    'diskVault',
    'Deployment',
    'external overdue',
  ])
    assert.equal(state[name].level, 'Critical')
  assert.equal(state['local overdue'].level, 'Warning')
  assert.equal(state['drill overdue'].level, 'Warning')
  assert.equal(evaluate({ at: now, site: { ...ok, tlsDays: 21 } }).Certificate.level, 'Warning')
  assert.throws(() => endpoint('http://example.invalid'), /endpoint/)
})
test('real loopback webhook, grouped events, bounded retries, cooldown, recovery and redaction', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ndv-alert-'))
  const payload = []
  let broken = true
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const part of req) body += part
    payload.push(JSON.parse(body).text)
    res.writeHead(broken ? 503 : 200).end()
  })
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const path = join(root, 'config')
    await write(
      path,
      JSON.stringify({ webhook: 'http://127.0.0.1:' + server.address().port + '/private-token' }),
    )
    const send = (text) => notify(path, text)
    const offline = await collect({ url: 'http://127.0.0.1:1', ready: 'http://127.0.0.1:1' })
    const faults = { ...full, ...offline, postgres: null, at: now }
    const active = evaluate(faults, [{ ...faults, at: now - 60000 }], { failed: true })
    for (const name of ['PostgreSQL', 'site', 'api', 'Backup failed'])
      assert.equal(active[name].level, 'Critical')
    let r = await dispatch({}, active, now, send)
    assert.ok(r.deliveryFailed)
    assert.equal(payload.length, 3)
    broken = false
    r = await dispatch(r.state, active, now + 60000, send)
    assert.equal(payload.length, 3)
    r = await dispatch(r.state, active, now + 121000, send)
    assert.equal(payload.length, 4)
    assert.match(payload.at(-1), /PostgreSQL/)
    r = await dispatch(r.state, active, now + 180000, send)
    assert.equal(payload.length, 4)
    r = await dispatch(r.state, {}, now + 240000, send)
    assert.deepEqual(r.state, {})
    assert.equal(payload.length, 5)
    assert.match(payload.at(-1), /Recovery/)
    assert.doesNotMatch(payload.join(''), /private-token|127\.0\.0\.1|postgres:\/\//i)
  } finally {
    server.close()
    await rm(root, { recursive: true, force: true })
  }
})
const critical = { level: 'Critical', action: 'Inspect service.' }
const warning = { level: 'Warning', action: 'Inspect service.' }
test('a short critical incident survives recovery during notification cooldown', async () => {
  const messages = []
  let attempts = 0
  const down = await dispatch({}, { PostgreSQL: critical }, now, async () => {
    attempts++
    throw Error('unavailable')
  })
  assert.equal(attempts, 3)
  const send = async (text) => messages.push(text)
  const healed = await dispatch(JSON.parse(JSON.stringify(down.state)), {}, now + 60000, send)
  assert.ok(healed.deliveryFailed)
  assert.equal(messages.length, 0)
  const result = await dispatch(JSON.parse(JSON.stringify(healed.state)), {}, now + 120000, send)
  assert.deepEqual(result.state, {})
  assert.equal(result.deliveryFailed, false)
  await dispatch(result.state, {}, now + 180000, send)
  assert.equal(messages.length, 1)
  assert.match(messages[0], /Recovery · PostgreSQL · 1 min/)
  assert.match(messages[0], /Critical 1/)
  assert.ok(messages[0].includes(new Date(now).toISOString()))
  assert.ok(messages[0].includes(new Date(now + 60000).toISOString()))
})
test('monitor process exits mid-delivery, then a fresh process drains the saved incident', async () => {
  const tmp = await mkdtemp(join(await realpath(tmpdir()), 'ndv-monitor-'))
  const messages = []
  let offline = true
  const server = createServer(async (req, res) => {
    if (req.url === '/site') return res.writeHead(offline ? 503 : 200).end()
    let body = ''
    for await (const part of req) body += part
    messages.push(JSON.parse(body).text)
    res.writeHead(200).end()
  })
  try {
    const root = await privateRoot(join(tmp, 'monitor'), true)
    const file = join(root, 'health.json')
    const config = join(root, 'alerts')
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const base = 'http://127.0.0.1:' + server.address().port
    await write(config, JSON.stringify({ webhook: base + '/events' }))
    await write(
      file,
      JSON.stringify({
        samples: [{ site: { ok: false }, at: now - 60000 }],
        incidents: {},
      }),
    )
    const run = async (ms) => {
      const code = [
        "import { watch } from './scripts/continuity/watch.mjs'",
        'Date.now = () => ' + (now + ms),
        ms === 0 ? 'globalThis.fetch = () => process.exit(71)' : '',
        "await watch('observe', process.env)",
      ].join('\n')
      const child = spawn(
        process.execPath,
        ['--import', 'tsx', '--input-type=module', '-e', code, 'monitor-fixture'],
        {
          windowsHide: true,
          stdio: 'ignore',
          env: {
            ...process.env,
            NDV_SITE_URL: base + '/site',
            NDV_MONITOR_ROOT: root,
            NDV_ALERT_FILE: config,
          },
        },
      )
      assert.equal((await once(child, 'close'))[0], ms ? 0 : 71)
      return JSON.parse(await readFile(file, 'utf8'))
    }
    // On Linux the kernel releases flock on abrupt death. On Windows the
    // existing vault mutex requires manual stale-lock handling after a crash.
    const first = await run(0)
    assert.ok(first.deliveryFailed)
    assert.equal(first.incidents.site.pending.critical, 1)
    if (process.platform === 'win32') await rm(join(root, '.busy'), { force: true })
    offline = false
    assert.equal((await run(60000)).incidents.site.level, 'Recovery')
    assert.equal(messages.length, 0)
    const drained = await run(120000)
    assert.equal(drained.deliveryFailed, false)
    assert.deepEqual(drained.incidents, {})
    assert.equal(messages.length, 1)
    assert.match(messages[0], /Recovery · site · 1 min/)
    assert.match(messages[0], /Critical 1/)
  } finally {
    server.close()
    await rm(tmp, { recursive: true, force: true })
  }
})
test('escalation, recurrence and prolonged outage compact without losing critical counts', async () => {
  const messages = []
  const send = async (text) => messages.push(text)
  let state = (await dispatch({}, { CPU: warning }, now, send)).state
  let attempts = 0
  const offline = async () => {
    attempts++
    throw Error('offline')
  }
  state = (await dispatch(state, { CPU: critical }, now + 60000, offline)).state
  for (let i = 1; i <= 2000; i++) {
    const active = i % 2 ? {} : { CPU: critical }
    const result = await dispatch(state, active, now + 60000 + i * 50, offline)
    assert.ok(result.deliveryFailed)
    state = result.state
  }
  assert.equal(attempts, 3)
  assert.ok(JSON.stringify(state).length < 512)
  const later = now + 21 * 86400000
  state = (await dispatch(state, { CPU: warning }, later, offline)).state
  assert.equal(attempts, 6)
  state = (await dispatch(state, { CPU: warning, api: critical }, later + 60000, offline)).state
  assert.equal(attempts, 6)
  state = (await dispatch(state, { CPU: warning, api: critical }, later + 120000, send)).state
  assert.equal(messages.length, 2)
  assert.match(messages[1], /Warning · CPU/)
  assert.match(messages[1], /Critical 1001 · recoveries 1000/)
  assert.match(messages[1], /Critical · api/)
  state = (await dispatch(state, { CPU: warning, api: critical }, later + 180000, send)).state
  assert.equal(messages.length, 2)
  state = (await dispatch(state, { CPU: critical }, later + 240000, send)).state
  assert.match(messages[2], /Critical · CPU/)
  assert.match(messages[2], /Recovery · api · 3 min/)
  state = (await dispatch(state, {}, later + 300000, send)).state
  await dispatch(state, { CPU: critical }, later + 360000, send)
  assert.match(messages[4], /Critical · CPU · 0 min/)
})
test('delivery checkpoints fail closed and unconfirmed old-format incidents survive upgrades', async () => {
  const messages = []
  const send = async (text) => messages.push(text)
  const fail = async () => {
    throw Error('checkpoint')
  }
  await assert.rejects(dispatch({}, { RAM: critical }, now, send, fail), /checkpoint/)
  assert.equal(messages.length, 0)
  let saved
  await assert.rejects(
    dispatch({}, { RAM: critical }, now, send, async (entry) => {
      if (entry.sent) throw Error('ack')
      saved = structuredClone(entry.state)
    }),
    /ack/,
  )
  assert.ok(saved.RAM.pending)
  assert.equal(messages.length, 1)
  const resumed = await dispatch(saved, {}, now + 180000, send)
  assert.deepEqual(resumed.state, {})
  assert.match(messages[1], /Recovery · RAM · 3 min/)
  const old = { site: { since: now, retry: now + 120000 } }
  const migrated = await dispatch(old, {}, now + 60000, send)
  assert.ok(migrated.deliveryFailed)
  await dispatch(migrated.state, {}, now + 120000, send)
  assert.match(messages[2], /Previous delivery unconfirmed/)
})
test('bounded batches retain every unsent code, including recoveries during drain', async () => {
  const messages = []
  const send = async (text) => messages.push(text)
  const active = Object.fromEntries(
    Array.from({ length: 64 }, (_, i) => [
      'Monitor-' + i,
      { ...critical, action: 'Check the service and its most recent release.' },
    ]),
  )
  await assert.rejects(dispatch({}, { ...active, extra: critical }, now, send), /alert_capacity/)
  assert.equal(messages.length, 0)
  let r = await dispatch({}, active, now, send)
  assert.ok(r.deliveryFailed)
  assert.ok(Object.values(r.state).some((row) => row.pending))
  for (let n = 1; n <= 10 && Object.keys(r.state).length; n++)
    r = await dispatch(r.state, {}, now + n * 60000, send)
  assert.deepEqual(r.state, {})
  assert.equal(r.deliveryFailed, false)
  assert.ok(messages.every((text) => text.length <= 3900))
  const all = messages.join('\n')
  for (const key of Object.keys(active)) {
    assert.equal(all.split('Recovery · ' + key + ' ·').length, 2)
  }
})
test('protect the newest and drilled generations and every live shared ciphertext', () => {
  const storage = randomUUID()
  const shared = digest('media')
  const records = Array.from({ length: 130 }, (_, i) => ({
    storage,
    created: ago(i * 24),
    index: { id: randomUUID(), blobs: [{ sha256: shared }, { sha256: digest(String(i)) }] },
  }))
  const result = plan(records, records.at(-1).index.id)
  assert.ok(result.ids.length > 110 && result.ids.length < 123)
  for (const r of [...records.slice(0, 7), records.at(-1)])
    assert.ok(!result.ids.includes(r.index.id))
  assert.ok(!result.objects.includes(shared + '.age'))
  assert.equal(result.objects.length, result.ids.length)
  assert.throws(() => plan([...records, { storage: randomUUID() }]), /mixed_storage/)
})
if (process.env.NDV_LAB === 'offline-fixtures')
  test('real short-lived TLS chain and stopped Caddy detected by an outside observer', async () => {
    const dir = process.env.NDV_LOSS
    const server = tls(
      { key: await readFile(join(dir, 'tls.key')), cert: await readFile(join(dir, 'tls.crt')) },
      (req, res) => res.end('healthy'),
    )
    try {
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      const site = await probe('https://127.0.0.1:' + server.address().port)
      assert.ok(site.ok)
      assert.equal(evaluate({ at: now, site }).Certificate.level, 'Critical')
      const edge = await probe('http://127.0.0.1:4499')
      assert.equal(edge.ok, false)
      assert.equal(
        evaluate({ at: now, site: edge }, [{ at: now - 60000, site: edge }]).site.level,
        'Critical',
      )
    } finally {
      server.close()
    }
  })
