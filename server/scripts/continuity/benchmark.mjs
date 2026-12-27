import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile, readdir, mkdtemp, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createApplication } from '../../src/application.ts'
import { synthetic } from '../../test/synthetic.mjs'
import { textured } from '../acceptance/textured.mjs'
import { lab, source } from '../backup/lab.mjs'
import { capture, tables } from '../backup/snapshot.mjs'
import { recover } from '../backup/restore.mjs'
import { size, verify, write, regular } from '../backup/vault.mjs'
import { fixture, review } from '../migration/fixture.mjs'
import { approved, inspectSource } from '../migration/source.mjs'
import { migrate } from '../migration/engine.mjs'
import { history, seal, scratch, transport, ship, validateRemote, retrieve } from './store.mjs'
import { cycle, rotate, status } from './cycle.mjs'
import { collect, pg } from './probe.mjs'
import { dispatch, evaluate } from './incidents.mjs'
const now = () => performance.now()
const cgroup = (name) => readFile('/sys/fs/cgroup/' + name, 'utf8')
assert.equal((await cgroup('cpu.max')).trim(), '200000 100000')
assert.equal(Number(await cgroup('memory.max')), 4 * 1024 ** 3)
const cpu = async () => Number((await cgroup('cpu.stat')).match(/usage_usec (\d+)/)[1])
async function io() {
  const data = await cgroup('io.stat')
  const total = (key) =>
    [...data.matchAll(new RegExp(key + '=(\\d+)', 'g'))].reduce((n, m) => n + Number(m[1]), 0)
  return [total('rbytes'), total('wbytes')]
}
async function driver(op, n, soak) {
  const r = await fetch('http://127.0.0.1:8391', {
    method: 'POST',
    body: JSON.stringify({ op, n, soak }),
    signal: AbortSignal.timeout(30000),
  })
  assert.ok(r.ok, op)
  return r.json()
}
const csv = (tag, values) =>
  console.log(tag + ' ' + values.map((v) => (typeof v === 'number' ? v.toFixed(3) : v)).join(','))
const columns =
  'scenario,clients,trial,elapsed_ms,requests,errors,writes,images,response_bytes,rps,p50_ms,p95_ms,p99_ms,ttfb95_ms,cpu_pct_2cores,peak_MiB,read_bytes,write_bytes,connections,locks,waiting,backup_bytes,capture_ms,encrypt_ms,upload_ms,verify_ms,upload_bytes,readback_bytes,upload_MB_s,checks,phase,operation_ms,vault_bytes,pending,pending_bytes,removed,restore_ms,restore_bytes,snapshot_writes,transfer_error'

// Allocated vault blocks after a row, not cumulative I/O. Count a queued
// snapshot and its durable encrypted staging area exactly once each.
async function disk(root, pending) {
  const dirs = await readdir(root)
  assert.ok(!dirs.some((f) => /^(?:\.transfer-|\.partial-|\.busy$)/.test(f)))
  const intents = dirs.filter((f) => f.startsWith('.pending-'))
  assert.deepEqual(
    intents,
    pending.length && dirs.includes('.pending-' + pending[0]) ? ['.pending-' + pending[0]] : [],
  )
  const blocks = new Map(
    execFileSync('du', ['--block-size=1', '--max-depth=1', '--', root], { encoding: 'utf8' })
      .trim()
      .split('\n')
      .map((line) => {
        const [bytes, path] = line.split('\t')
        return [basename(path), Number(bytes)]
      }),
  )
  const queued = [...pending, ...intents].reduce((n, id) => n + blocks.get(id), 0)
  const total = blocks.get(basename(root))
  assert.ok(total > 0 && queued <= total && (!pending.length || queued > 0))
  return { total, queued }
}

// Include both successful payloads after reconnection. The newest receipt
// alone omits the resumed upload. Markers and HTTP headers are not payload.
function measure(remote, disconnect) {
  const metrics = { sent: 0, total: 0, transferMs: 0, verifyMs: 0, commits: [] }
  const wire = {
    ...remote,
    async upload(dir) {
      if (disconnect) await driver('down')
      const start = now()
      try {
        await remote.upload(dir)
      } finally {
        metrics.transferMs += now() - start
      }
      for (const file of await readdir(dir)) metrics.sent += await regular(join(dir, file))
    },
    async download(dir, items) {
      const start = now()
      await remote.download(dir, items)
      metrics.total += items.reduce((n, f) => n + f.bytes, 0)
      metrics.verifyMs += now() - start
    },
    async commit(path, id) {
      await remote.commit(path, id)
      metrics.commits.push(id)
    },
  }
  return { wire, metrics }
}
const load = async () => approved(JSON.parse(await readFile('/input/history.json', 'utf8')))
const identity = '/tmp/test-age'
execFileSync('age-keygen', ['-o', identity], { stdio: 'ignore' })
const recipient = execFileSync('age-keygen', ['-y', identity], { encoding: 'utf8' }).trim()
await write(
  '/tmp/remote.conf',
  '[mock]\ntype = webdav\nurl = http://127.0.0.1:8390\nvendor = other\n',
)
const setup = async (ctx, root) => {
  await migrate(ctx, 'apply', await review(ctx))
  const storage = await ctx.store.identity()
  const remote = await transport('/tmp/remote.conf', 'mock:' + storage)
  return { config: source(ctx), root, storage, remote, recipient, dbVolume: ctx.dbVolume }
}
async function scale(dataset, n) {
  const dir = await mkdtemp('/tmp/ndv-scale-')
  try {
    const data = n ? await synthetic(n, dir) : null
    if (dataset === 'originals100') await textured(data, dir)
    const sourceData = data
      ? () => inspectSource({ data, root: dir, archive: { revision: dataset, history: [] } })
      : load
    await lab(({ root, config, target }) =>
      fixture(async (ctx) => {
        const options = await setup(ctx, root)
        const { remote, storage } = options
        const first = await cycle(options)
        const second = await cycle(options)
        const t = now()
        await scratch(root, async (blank) => {
          const item = await retrieve(
            blank,
            remote,
            second.id,
            second.receipt.pin,
            identity,
            storage,
          )
          await recover(
            config,
            blank,
            item.id,
            target(async () => {}),
          )
        })
        csv('SCALE', [
          dataset,
          first.bytes,
          first.captureMs,
          first.receipt.encryptMs,
          first.receipt.transferMs,
          first.receipt.verifyMs,
          first.receipt.sent,
          second.receipt.sent,
          now() - t,
          100 * (1 - second.receipt.sent / first.receipt.sent),
        ])
        assert.ok(second.receipt.sent < first.receipt.sent)
      }, sourceData),
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
const mode = process.argv[2]
if (mode === 'scale') {
  console.log(
    'SCALE dataset,bytes,capture_ms,encrypt_ms,upload_ms,verify_ms,initial_bytes,increment_bytes,restore_ms,saved_pct',
  )
  for (const [dataset, n] of [
    ['approved'],
    ['shared100', 100],
    ['shared1000', 1000],
    ['shared10000', 10000],
    ['originals100', 100],
  ])
    await scale(dataset, n)
} else
  await lab(({ root, config: maintenance, target }) =>
    fixture(async (ctx) => {
      const opts = await setup(ctx, root)
      const { config, remote, storage } = opts
      const app = await createApplication(
        {
          ...ctx.runtime,
          media: ctx.media,
          identity: true,
          origin: 'http://127.0.0.1:4198',
        },
        () => {},
      )
      try {
        await app.listen(4198, '127.0.0.1')
        await driver('init')
        let last = {},
          incidents = {},
          probes = 0
        const url = await app.getUrl()
        const alerts = []
        const state = () => status(root, storage)
        const records = () => history(root, storage)
        const writes = async (query) =>
          Number((await query('select count(*) as n from library_receipts')).rows[0].n)
        async function monitor() {
          last = await collect(
            {
              url: url + '/api/v1/catalog',
              ready: url + '/health/ready',
              config,
              storage,
              paths: { diskMedia: ctx.media, diskDB: '/tmp/db', diskVault: root },
            },
            last,
          )
          assert.ok(last.postgres && last.site.ok && last.api.ok && last.media)
          probes++
          const current = evaluate(last, [], { ...(await state()), drill })
          const delivery = await dispatch(incidents, current, Date.now(), async (text) => {
            for (const line of text.split('\n'))
              if (line.includes(' · External transfer · ')) alerts.push(line.split(' · ')[0])
          })
          incidents = delivery.state
        }
        const seed = await cycle(opts)
        await recover(
          maintenance,
          root,
          seed.id,
          target(async () => {}),
        )
        const drill = new Date().toISOString()
        await monitor()

        // Run after the client window, never include a control restore in
        // HTTP latency or upload totals. The blank vault has no local copy.
        async function restore(result, expectedWrites) {
          const start = now()
          await scratch(root, async (blank) => {
            const item = await retrieve(
              blank,
              remote,
              result.id,
              result.receipt.pin,
              identity,
              storage,
            )
            assert.equal(item.bytes, result.bytes)
            await recover(
              maintenance,
              blank,
              item.id,
              target(async ({ query }) => {
                assert.equal(await writes(query), expectedWrites)
                assert.equal((await query('select 1 from sessions limit 1')).rowCount, 0)
              }),
            )
          })
          return now() - start
        }

        let interrupted,
          outageSnapshots = 0,
          maxPending = 0,
          elapsed = 0
        console.log('RUN ' + columns)
        if (mode === 'matrix') console.log('R2 ' + columns)
        async function row(name, n, trial, ms, phase = name, tag = 'RUN') {
          const soak = name === 'soak'
          const prior = await state()
          const { wire, metrics } = measure(remote, phase === 'offline')
          const before = await io(),
            c = await cpu()
          let peak = 0,
            connections = 0,
            locks = 0,
            waiting = 0
          const prev = probes
          let measuredId
          let info = {},
            archive = prior.bytes,
            captureMs = 0,
            operationMs = 0,
            removed = 0
          if (!soak || trial === 1) await driver('start', n, soak)
          const begun = now()
          let stop = false
          const sampling = (async () => {
            do {
              peak = Math.max(peak, Number(await cgroup('memory.current')))
              const p = await pg(ctx.pool)
              connections = Math.max(connections, p.connections)
              locks = Math.max(locks, p.locks)
              waiting = Math.max(waiting, p.waiting)
              await delay(soak ? 2000 : 100)
            } while (!stop)
          })()
          try {
            if (phase === 'monitor' || soak || phase === 'cycle') await monitor()
            if (phase === 'encrypt' || phase === 'upload') {
              const t = now()
              const { m } = await capture(config, root, { dbVolume: ctx.dbVolume })
              captureMs = now() - t
              archive = size(m)
              measuredId = m.id
              await scratch(root, async (dir) => {
                const start = now()
                const packet = await seal(root, m.id, recipient, dir, storage)
                const encryptMs = now() - start
                if (phase === 'upload') info = await ship(root, wire, dir, packet)
                info.encryptMs = encryptMs
              })
              operationMs = now() - t
            }
            if (phase === 'verify')
              await scratch(root, async (dir) => {
                const t = now()
                await verify(root, seed.id, tables)
                const record = (await records())[0]
                await validateRemote(wire, dir, record)
                operationMs = info.verifyMs = now() - t
              })
            if (phase === 'rotation') {
              const t = now()
              const plan = await rotate(root, storage, true, true)
              operationMs = now() - t
              removed = plan.removed
              assert.equal(plan.confirmedCopy, seed.id)
              assert.ok(removed > 0)
            }
            if (['backup', 'cycle', 'offline', 'queue', 'reconnect'].includes(phase)) {
              if (phase === 'reconnect') await driver('up')
              const t = now()
              const call = () => cycle({ ...opts, remote: wire, localOnly: phase === 'backup' })
              const offline = phase === 'offline' || phase === 'queue'
              if (offline) await assert.rejects(call, /transfer/)
              else await call()
              operationMs = now() - t
              const result = await state()
              assert.notEqual(result.id, prior.id)
              assert.ok(result.local > prior.local)
              captureMs = result.captureMs
              archive = result.bytes
              if (offline || phase === 'backup') {
                assert.deepEqual(result.receipt, prior.receipt)
                assert.equal(result.external, prior.external)
                assert.equal(metrics.sent + metrics.total, 0)
                assert.equal(!!result.transferError, offline)
                if (phase === 'offline') interrupted = result.id
                if (offline) outageSnapshots++
                assert.deepEqual(
                  result.pending,
                  phase === 'queue' ? [interrupted, result.id] : [result.id],
                )
              } else {
                assert.deepEqual(result.pending, [])
                assert.ok(!result.transferError)
                assert.equal(result.receipt.id, result.id)
                assert.equal(result.external, result.local)
                assert.ok(metrics.sent > 0 && metrics.total > metrics.sent)
                info = result.receipt
                if (phase === 'reconnect') {
                  assert.deepEqual(metrics.commits, [interrupted, result.id])
                  assert.ok(metrics.sent > info.sent && metrics.total > info.total)
                  info = { ...metrics, encryptMs: info.encryptMs }
                } else {
                  assert.deepEqual(metrics.commits, [result.id])
                  assert.equal(metrics.sent, info.sent)
                }
              }
              if (soak) {
                await monitor()
                if (offline) assert.deepEqual(alerts, ['Critical'])
              }
            }
            await delay(Math.max(0, Math.ceil(ms - (now() - begun))))
          } finally {
            stop = true
          }
          const continuous = soak && trial < 30
          const b = await driver(continuous ? 'slice' : 'stop')
          const after = await io()
          const cpuPct = ((await cpu()) - c) / (now() - begun) / 20
          await sampling
          elapsed += b.ms
          assert.equal(b.errors, 0)
          assert.ok(b.images && b.writes)
          if (!continuous) assert.equal(await writes(ctx.query), Number(b.revision))

          const result = await state()
          const { pending } = result
          maxPending = Math.max(maxPending, pending.length)
          assert.ok(pending.length <= 2)
          const usage = await disk(root, pending)
          const m = await verify(root, measuredId ?? result.id, tables)
          const count = m.tables.library_receipts.rows
          if (result.transferError) {
            assert.equal(pending[0], interrupted)
            assert.ok((await readdir(root)).includes('.pending-' + interrupted))
            if (phase === 'queue') {
              const previous = await verify(root, prior.id, tables)
              assert.ok(count > previous.tables.library_receipts.rows)
            }
          }
          if (phase === 'reconnect') {
            const resumed = (await records()).find((r) => r.index.id === interrupted)
            assert.ok(resumed)
            await scratch(root, (dir) => validateRemote(remote, dir, resumed))
          }
          const restored = phase === 'reconnect' && !soak ? await restore(result, count) : 0
          const transferMs = metrics.transferMs
          csv(tag, [
            name,
            n,
            trial,
            b.ms,
            b.requests,
            b.errors,
            b.writes,
            b.images,
            b.bytes,
            b.rps,
            b.p50,
            b.p95,
            b.p99,
            b.ttfb95,
            cpuPct,
            peak / 2 ** 20,
            after[0] - before[0],
            after[1] - before[1],
            connections,
            locks,
            waiting,
            archive,
            captureMs,
            info.encryptMs ?? 0,
            transferMs,
            metrics.verifyMs,
            metrics.sent,
            metrics.total,
            metrics.sent ? metrics.sent / transferMs / 1000 : 0,
            probes - prev,
            phase,
            operationMs,
            usage.total,
            pending.length,
            usage.queued,
            removed,
            restored,
            restored ? result.receipt.total : 0,
            count,
            Number(!!result.transferError),
          ])
        }
        if (mode === 'soak') {
          // A single uninterrupted HTTP session, including ten minutes with
          // the WebDAV process stopped and a rotation during the outage.
          const phases = {
            1: 'cycle',
            10: 'offline',
            11: 'queue',
            12: 'queue',
            13: 'queue',
            16: 'queue',
            17: 'rotation',
            19: 'queue',
            20: 'reconnect',
            21: 'rotation',
            25: 'cycle',
            30: 'cycle',
          }
          for (let i = 1; i <= 30; i++) await row('soak', 25, i, 60000, phases[i] ?? 'monitor')
          assert.ok(elapsed >= 1800000)
          assert.deepEqual(alerts, ['Critical', 'Recovery'])
          assert.equal(outageSnapshots, 6)
          assert.equal(maxPending, 2)
          assert.equal((await records()).length, 6)
          const result = await cycle(opts)
          const count = await writes(ctx.query)
          const restored = await restore(result, count)
          const m = await verify(root, result.id, tables)
          assert.equal(m.tables.library_receipts.rows, count)
          assert.deepEqual(result.pending, [])
          console.log(
            'PROOF',
            JSON.stringify({
              probes,
              alerts: alerts.length,
              notifications: alerts,
              verified: (await records()).length,
              receipts: count,
              elapsed_ms: elapsed,
              outage_snapshots: outageSnapshots,
              peak_pending: maxPending,
              pending: result.pending.length,
              restore_ms: restored,
              restore_bytes: result.receipt.total,
              logBytes: await regular(join(root, 'operations.jsonl')),
              events: (await cgroup('memory.events')).trim(),
            }),
          )
        } else {
          assert.equal(mode, 'matrix')
          for (let trial = 1; trial <= 3; trial++)
            for (const n of [1, 10, 25, 50]) {
              for (const name of [
                'baseline',
                'backup',
                'cycle',
                'offline',
                'queue',
                'reconnect',
                'rotation',
              ])
                await row(name, n, trial, 2200)
              // Retain the remaining NDV-045 stage-specific comparisons.
              for (const name of ['monitor', 'encrypt', 'upload', 'verify'])
                await row(name, n, trial, 2200, name, 'R2')
            }
          assert.equal(outageSnapshots, 24)
          assert.equal(maxPending, 2)
        }
      } finally {
        await app.close()
      }
    }, load),
  )
