import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createServer as tls } from 'node:https'
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { write, digest } from '../backup/vault.mjs'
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
