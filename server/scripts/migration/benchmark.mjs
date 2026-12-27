import { createHash } from 'node:crypto'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { createApplication } from '../../src/application.ts'
import { synthetic } from '../../test/synthetic.mjs'
import { textured } from '../acceptance/textured.mjs'
import { lab, source } from '../backup/lab.mjs'
import { capture } from '../backup/snapshot.mjs'
import { recover } from '../backup/restore.mjs'
import { size } from '../backup/vault.mjs'
import { streamSource } from '../catalog/source.mts'
import { inspectSource, approved } from './source.mjs'
import { fixture } from './fixture.mjs'
import { migrate } from './engine.mjs'

const now = () => performance.now()
async function measure(work) {
  const start = now()
  const value = await work()
  return { value, ms: now() - start }
}
const round = (n) => +n.toFixed(2)
const csv = (name, row) =>
  console.log(
    name +
      ' ' +
      Object.values(row)
        .map((n) => (typeof n === 'number' ? round(n) : n))
        .join(','),
  )
async function loadTest(ctx, trial) {
  const api = await createApplication({ ...ctx.runtime, media: ctx.media }, () => {})
  try {
    await api.listen(0, '127.0.0.1')
    const url = (await api.getUrl()) + '/api/v1/catalog'
    const first = await fetch(url)
    assert.ok(first.ok)
    const body = await first.text()
    for (const clients of [1, 10, 25, 50]) {
      const times = []
      let done = false,
        errors = 0
      const verify = async () => {
        for (let i = 0; i < 3; i++) await migrate(ctx, 'reconcile')
      }
      const start = now()
      await Promise.all([
        verify().finally(() => {
          done = true
        }),
        ...Array.from({ length: clients }, async () => {
          do {
            const t = now()
            try {
              const response = await fetch(url, { signal: AbortSignal.timeout(15000) })
              if (!response.ok || (await response.text()) !== body) errors++
            } catch {
              errors++
            }
            times.push(now() - t)
          } while (!done)
        }),
      ])
      times.sort((a, b) => a - b)
      csv('LOAD', {
        trial,
        clients,
        requests: times.length,
        errors,
        p95: times[Math.ceil(times.length * 0.95) - 1],
        rps: (times.length * 1000) / (now() - start),
      })
      assert.equal(errors, 0)
    }
  } finally {
    await api.close()
  }
}
const constrained = process.env.NDV_CGROUP === '1'
const counter = async (file) => readFile('/sys/fs/cgroup/' + file, 'utf8')
if (constrained) {
  assert.equal((await counter('cpu.max')).trim(), '200000 100000')
  assert.equal(Number(await counter('memory.max')), 4 * 1024 ** 3)
}
async function cpu() {
  if (constrained) return Number((await counter('cpu.stat')).match(/usage_usec (\d+)/)[1])
  const usage = process.cpuUsage()
  return usage.user + usage.system
}
console.log(
  'BENCH dataset,trial,works,plan_ms,preflight_ms,apply_ms,repeat_ms,verify_ms,copy_MB_s,sha_MB_s,backup_ms,restore_ms,peak_MiB,cpu_pct,db_bytes,media_bytes,saved_bytes,lock_ms,backup_lock_ms,backup_bytes,objects',
)
console.log('LOAD trial,clients,requests,errors,p95_ms,rps')
for (const [dataset, n] of [
  ['approved'],
  ['shared100', 100],
  ['shared1000', 1000],
  ['shared10000', 10000],
  ['originals100', 100],
]) {
  const root = await mkdtemp(join(tmpdir(), 'ndv-scale-'))
  try {
    const data = n ? await synthetic(n, root) : undefined
    if (dataset === 'originals100') {
      await textured(data, root)
    }
    const load = data
      ? () => inspectSource({ data, root, archive: { revision: dataset, history: [] } })
      : constrained
        ? async () =>
            approved({ archive: JSON.parse(await readFile('/input/history.json', 'utf8')) })
        : approved
    for (let trial = 1; trial <= 3; trial++)
      await lab(({ config, target, root: vault }) =>
        fixture(async (ctx) => {
          const initial = await load()
          const bytes = initial.summary.bytes
          const started = now(),
            before = await cpu()
          let peak = 0
          async function sample() {
            const value = constrained
              ? Number(await counter('memory.current'))
              : process.memoryUsage().rss
            peak = Math.max(peak, value)
          }
          await sample()
          const timer = setInterval(() => void sample(), 50)
          try {
            const p = await measure(() => migrate(ctx, 'plan'))
            const expect = p.value.token
            const v = await measure(() => migrate(ctx, 'verify', { report: p.value, expect }))
            const apply = () => migrate(ctx, 'apply', { report: v.value, expect })
            const a = await measure(apply)
            const r = await measure(apply)
            assert.equal(r.value.result, 'unchanged')
            assert.equal(r.value.revision, a.value.revision)
            const integrity = await measure(() => migrate(ctx, 'reconcile'))
            const sha = await measure(async () => {
              for (const f of initial.objects.values()) {
                const h = createHash('sha256')
                for await (const part of streamSource(initial.root, f)) h.update(part)
                assert.equal(h.digest('hex'), f.sha256)
              }
            })
            const backup = await measure(() => capture(source(ctx), vault))
            const { m, lockMs } = backup.value
            const restore = await measure(() =>
              recover(
                config,
                vault,
                m.id,
                target(async ({ result }) => assert.equal(result.revision, a.value.revision)),
              ),
            )
            await sample()
            csv('BENCH', {
              dataset,
              trial,
              works: initial.data.works.length,
              plan: p.ms,
              preflight: v.ms,
              apply: a.ms,
              repeat: r.ms,
              verify: integrity.ms,
              copy: bytes / a.value.copyMs / 1000,
              sha: bytes / sha.ms / 1000,
              backup: backup.ms,
              restore: restore.ms,
              peak: peak / 1024 ** 2,
              cpu: ((await cpu()) - before) / (now() - started) / 10,
              db: m.databaseBytes,
              bytes,
              saved: initial.summary.savedBytes,
              lock: a.value.lockMs,
              backupLock: lockMs,
              backupBytes: size(m),
              objects: m.objects.length,
            })
          } finally {
            clearInterval(timer)
          }
          if (!n) await loadTest(ctx, trial)
        }, load),
      )
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  }
}
