import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile, readdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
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
import { cycle, status } from './cycle.mjs'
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
  return { config: source(ctx), root, storage, remote, recipient }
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
          alerts = 0,
          probes = 0
        const url = await app.getUrl()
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
          const state = await status(root, storage)
          const current = evaluate(last, [], state.external ? { ...state, drill } : undefined)
          const delivery = await dispatch(incidents, current, Date.now(), async (text) => {
            if (!text.includes('Backup failed')) return
            alerts++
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
        console.log(
          'RUN scenario,clients,trial,elapsed_ms,requests,errors,writes,images,response_bytes,rps,p50_ms,p95_ms,p99_ms,ttfb95_ms,cpu_pct_2cores,peak_MiB,read_bytes,write_bytes,connections,locks,waiting,backup_bytes,capture_ms,encrypt_ms,upload_ms,verify_ms,upload_bytes,readback_bytes,upload_MB_s,checks',
        )
        async function row(name, n, trial, ms) {
          const soak = name === 'soak'
          const before = await io(),
            c = await cpu()
          let peak = 0,
            connections = 0,
            locks = 0,
            waiting = 0
          const prev = probes
          let info = {},
            archive = seed.bytes,
            captureMs = 0
          const begun = now()
          if (!soak || trial === 1) await driver('start', n, soak)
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
            if (name === 'monitor' || soak || name === 'cycle') await monitor()
            if (name === 'backup' || name === 'upload' || name === 'encrypt') {
              const t = now()
              const { m } = await capture(config, root)
              captureMs = now() - t
              archive = size(m)
              if (name !== 'backup')
                await scratch(root, async (dir) => {
                  const start = now()
                  const packet = await seal(root, m.id, recipient, dir, storage)
                  const encryptMs = now() - start
                  if (name === 'upload') info = await ship(root, remote, dir, packet)
                  info.encryptMs = encryptMs
                })
            }
            if (name === 'verify')
              await scratch(root, async (dir) => {
                const t = now()
                await verify(root, seed.id, tables)
                const record = (await history(root, storage))[0]
                info.total = (await validateRemote(remote, dir, record)).bytes
                info.verifyMs = now() - t
              })
            if (name === 'cycle' || (soak && [1, 10, 20, 30].includes(trial))) {
              let interrupted
              if (soak && trial === 10) {
                await driver('down')
                await assert.rejects(cycle(opts), /transfer/)
                interrupted = (await status(root, storage)).id
                assert.ok(interrupted)
                await monitor()
                await monitor()
                assert.equal(alerts, 1)
                await driver('up')
              }
              const result = await cycle(opts)
              if (interrupted) {
                assert.notEqual(result.id, interrupted)
                const recovered = (await history(root, storage)).find(
                  (r) => r.index.id === interrupted,
                )
                assert.ok(recovered)
                await scratch(root, (dir) => validateRemote(remote, dir, recovered))
              }
              captureMs = result.captureMs
              archive = result.bytes
              info = result.receipt
              if (soak) await monitor()
            }
            await delay(Math.max(0, ms - (now() - begun)))
          } finally {
            stop = true
          }
          const continuous = soak && trial < 30
          const b = await driver(continuous ? 'slice' : 'stop')
          await sampling
          const after = await io()
          csv('RUN', [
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
            ((await cpu()) - c) / (now() - begun) / 20,
            peak / 2 ** 20,
            after[0] - before[0],
            after[1] - before[1],
            connections,
            locks,
            waiting,
            archive,
            captureMs,
            info.encryptMs ?? 0,
            info.transferMs ?? 0,
            info.verifyMs ?? 0,
            info.sent ?? 0,
            info.total ?? 0,
            info.sent ? info.sent / info.transferMs / 1000 : 0,
            probes - prev,
          ])
          assert.equal(b.errors, 0)
          assert.ok(b.images && b.writes)
          if (!continuous)
            assert.equal(
              (await ctx.query('select count(*)::text as n from library_receipts')).rows[0].n,
              b.revision,
            )
          assert.equal(
            (await readdir(root)).filter(
              (f) =>
                f.startsWith('.transfer-') ||
                f.startsWith('.partial-') ||
                f.startsWith('.pending-') ||
                f === '.busy',
            ).length,
            0,
          )
        }
        if (mode === 'soak') {
          for (let i = 1; i <= 30; i++) await row('soak', 25, i, 60000)
          assert.equal(alerts, 2)
          assert.equal((await history(root, storage)).length, 6)
          const result = await cycle(opts)
          await scratch(root, async (blank) => {
            await retrieve(blank, remote, result.id, result.receipt.pin, identity, storage)
            await recover(
              maintenance,
              blank,
              result.id,
              target(async () => {}),
            )
          })
          const m = await verify(root, result.id, tables)
          assert.equal(
            m.tables.library_receipts.rows,
            Number((await ctx.query('select count(*) as n from library_receipts')).rows[0].n),
          )
          console.log(
            'PROOF',
            JSON.stringify({
              probes,
              alerts,
              verified: (await history(root, storage)).length,
              receipts: m.tables.library_receipts.rows,
              logBytes: await regular(join(root, 'operations.jsonl')),
              events: (await cgroup('memory.events')).trim(),
            }),
          )
        } else {
          for (let trial = 1; trial <= 3; trial++)
            for (const n of [1, 10, 25, 50])
              for (const name of [
                'baseline',
                'monitor',
                'backup',
                'encrypt',
                'upload',
                'verify',
                'cycle',
              ])
                await row(name, n, trial, 2200)
        }
      } finally {
        await app.close()
      }
    }, load),
  )
