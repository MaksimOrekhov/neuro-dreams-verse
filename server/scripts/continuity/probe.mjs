import { request as http } from 'node:http'
import { request as https } from 'node:https'
import { readFile, statfs } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { database } from '../../src/bootstrap.ts'
import { LocalStorage } from '../../src/media/local.ts'
import { requireSafe } from '../backup/vault.mjs'
import { readState } from '../../../scripts/deploy-state.mjs'

const run = promisify(execFile)
const percent = (part, total) => (total ? Math.round((part * 1000) / total) / 10 : 0)
export function endpoint(url) {
  const u = new URL(url)
  requireSafe(
    (u.protocol === 'https:' || (u.protocol === 'http:' && u.hostname === '127.0.0.1')) &&
      !u.username &&
      !u.password,
    'endpoint',
  )
  return u
}
export function probe(url) {
  const u = endpoint(url)
  const secure = u.protocol === 'https:'
  return new Promise((resolve) => {
    const begin = performance.now()
    const req = (secure ? https : http)(u, { signal: AbortSignal.timeout(4500) }, (res) => {
      const ttfb = performance.now() - begin
      const expiry = secure ? Date.parse(res.socket.getPeerCertificate().valid_to) : null
      res.on('error', () => resolve({ ok: false }))
      res.on('end', () =>
        resolve({
          ok: res.statusCode === 200,
          status: res.statusCode,
          ttfb,
          latency: performance.now() - begin,
          tlsDays: secure ? Math.floor((expiry - Date.now()) / 86400000) : null,
        }),
      )
      res.resume()
    })
    req.on('error', (e) => resolve({ ok: false, tlsError: /TLS|CERT|SSL/.test(e.code ?? '') }))
    req.end()
  })
}
async function host(last) {
  const proc = (name) => readFile('/proc/' + name, 'utf8')
  const cpu = (await proc('stat')).split('\n')[0].trim().split(/\s+/).slice(1, 9).map(Number)
  const total = cpu.reduce((a, b) => a + b),
    idle = cpu[3] + cpu[4]
  const mem = await proc('meminfo')
  const get = (name) => Number(mem.match(new RegExp(name + ':\\s+(\\d+)'))[1]) * 1024
  return {
    total,
    idle,
    cpu:
      last && last.total < total
        ? percent(total - last.total - idle + last.idle, total - last.total)
        : null,
    ram: percent(get('MemTotal') - get('MemAvailable'), get('MemTotal')),
    available: get('MemAvailable'),
    swap: get('SwapTotal') - get('SwapFree'),
    uptime: Number((await proc('uptime')).split(' ')[0]),
  }
}
async function disk(path, last) {
  const s = await statfs(path)
  const free = s.bavail * s.bsize
  return {
    free,
    growth: last ? last.free - free : 0,
    used: percent(s.blocks - s.bavail, s.blocks),
    inodes: percent(s.files - s.ffree, s.files),
  }
}
export async function pg(pool) {
  const {
    rows: [data],
  } = await pool.query(
    "select (select count(*)::int from pg_stat_activity where backend_type='client backend') connections,current_setting('max_connections')::int capacity,(select count(*)::int from pg_locks where not granted) waiting,(select count(*)::int from pg_locks) locks,pg_database_size(current_database())::float8 db_bytes,(select sum(size)::float8 from pg_ls_waldir()) wal_bytes,(select coalesce(sum(bytes),0)::float8 from media_files) media_bytes,(select storage_id from media_binding) storage",
  )
  return data
}
async function containers(names) {
  const docker = async (...args) =>
    (await run('docker', args, { timeout: 4000, maxBuffer: 4 * 1024 ** 2 })).stdout
  const result = []
  requireSafe(
    names.length > 0 &&
      names.length <= 8 &&
      names.every((n) => /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(n)),
    'containers',
  )
  for (const name of names) {
    const line = await docker(
      'inspect',
      '--format',
      '{{.State.Running}} {{.State.OOMKilled}} {{.RestartCount}} {{if .State.Health}}{{.State.Health.Status}}{{end}}',
      name,
    )
    const [running, oom, restarts, health] = line.trim().split(' ')
    result.push({
      running: running === 'true',
      oom: oom === 'true',
      restarts: Number(restarts),
      healthy: !health || health === 'healthy',
    })
  }
  // The first service is the structured API access logger. Never persist raw entries.
  const lines = await docker('logs', '--since', '5m', '--tail', '5000', names[0])
  let requests = 0,
    errors = 0
  for (const line of lines.split('\n')) {
    try {
      const item = JSON.parse(line)
      if (item.operation === 'http' && Number.isInteger(item.status)) {
        requests++
        if (item.status >= 500) errors++
      }
    } catch {
      /* skip non-HTTP lines */
    }
  }
  return { services: result, requests, errors }
}
export async function collect(options, last = {}) {
  const { url, ready, config, paths, storage, names, deployment } = options
  const m = { at: Date.now() }
  async function sample(k, fn) {
    try {
      m[k] = await fn()
    } catch {
      m[k] = null
    }
  }
  const tasks = [sample('site', () => probe(url))]
  if (ready) tasks.push(sample('api', () => probe(ready)))
  if (config) {
    tasks.push(
      sample('host', () => host(last.host)),
      sample('postgres', async () => {
        const pool = database(config)
        try {
          const { storage: binding, ...result } = await pg(pool)
          requireSafe(binding === storage, 'binding')
          return result
        } finally {
          await pool.end()
        }
      }),
      sample('media', async () => (await new LocalStorage(config.media).identity()) === storage),
    )
    for (const [name, path] of Object.entries(paths))
      tasks.push(sample(name, () => disk(path, last[name])))
    if (names) tasks.push(sample('docker', () => containers(names)))
    if (deployment)
      tasks.push(
        sample('deploy', async () => {
          const state = await readState(deployment)
          return { active: state.active?.sha ?? null, pending: !!state.pending }
        }),
      )
  }
  await Promise.all(tasks)
  return m
}
