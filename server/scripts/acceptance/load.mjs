import assert from 'node:assert/strict'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { mkdtemp, rm, readdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createApplication } from '../../src/application.ts'
import { fixture } from '../../test/media-fixture.mjs'
import { synthetic } from '../../test/synthetic.mjs'
import template from '../../test/manifest-v1.json' with { type: 'json' }
import { live } from '../../../app/src/content/live.ts'
import { textured } from './textured.mjs'
import { lab, source } from '../backup/lab.mjs'
import { capture } from '../backup/snapshot.mjs'
import { recover } from '../backup/restore.mjs'
import { enable, produce, stage, client } from '../publication/producer.mjs'
import { origin } from '../account-stack.mjs'

const now = () => performance.now()
const mib = 1024 ** 2
const percentile = (a, p) =>
  a.length ? [...a].sort((a, b) => a - b)[Math.ceil(a.length * p) - 1] : null
const times = (a) => [0.5, 0.95, 0.99].map((p) => percentile(a, p))
const scenario = process.argv[2]
assert.ok(['internal', '100', '1000', '10000', 'unique', 'unique100', 'soak'].includes(scenario))
const dir = ['internal', 'soak'].includes(scenario)
  ? null
  : await mkdtemp(resolve('node_modules/pressure-'))
const url = origin + '/api/v1/catalog'
async function driver(action, users, offset) {
  const res = await fetch('http://127.0.0.1:4199', {
    method: 'POST',
    body: JSON.stringify({ action, users, offset }),
    signal: AbortSignal.timeout(90000),
  })
  assert.equal(res.status, 200, 'load driver')
  return res.json()
}
function summarize(metrics) {
  const out = {}
  for (const [name, m] of Object.entries(metrics)) {
    const { times: lat, headers, ...totals } = m
    out[name] = {
      ...totals,
      n: lat.length,
      p: times(lat),
      ttfb: times(headers),
      mibps: ((m.bytes / mib) * 1000) / lat.reduce((x, v) => x + v, 0),
    }
    assert.ok(lat.length || m.limited, name + ' failed')
    assert.equal(m.errors + m.timeouts, 0, name)
  }
  return out
}
async function run(ctx, env, data) {
  const q = ctx.query
  await q('create extension if not exists pg_stat_statements')
  const calls = async () =>
    Number(
      (
        await q(
          'select coalesce(sum(calls),0) as n from pg_stat_statements where dbid=(select oid from pg_database where datname=current_database())',
        )
      ).rows[0].n,
    )
  const size = async () => {
    const r = (
      await q(
        'select pg_database_size(current_database()) as db,sum(bytes) as media,count(*) as objects,(select count(*) from pg_stat_activity where datname=current_database()) as connections from media_files',
      )
    ).rows[0]
    return {
      db: Number(r.db) / mib,
      media: Number(r.media) / mib,
      objects: Number(r.objects),
      connections: Number(r.connections),
    }
  }
  assert.ok((await ctx.sync({ apply: true })).ready)
  const baseline = await size()
  const extension = scenario === 'internal' ? await enable(ctx) : null
  const api = await createApplication(
    { ...ctx.runtime, media: ctx.media, identity: true, origin, publicationSandbox: !!extension },
    () => {},
    extension?.modules,
  )
  const lag = monitorEventLoopDelay({ resolution: 20 })
  try {
    await api.listen(4198, '127.0.0.1')
    assert.equal((await driver('init')).count, data.works.length)
    const works = data.works.length
    if (scenario === 'soak') {
      lag.enable()
      const start = now()
      let offset = 0,
        backup = null,
        stamp = start,
        next = 60000,
        total = 0
      const metrics = []
      do {
        const before = await calls()
        const action = driver('read', 10, offset++)
        if (!backup && now() - start >= 900000) {
          await driver('begin', 10)
          const t = now()
          await capture(source(ctx), env.root)
          backup = now() - t
          const concurrent = await driver('finish')
          summarize(concurrent)
          metrics.push({ queries: 0, row: concurrent })
        }
        const row = await action
        const queries = (await calls()) - before - 1
        summarize(row)
        metrics.push({ queries, row })
        if (now() - start >= next || now() - start >= 1800000) {
          const memory = process.memoryUsage()
          const m = metrics.flatMap((r) => Object.values(r.row))
          const lat = m.flatMap((v) => v.times)
          const sum = (k) => m.reduce((n, r) => n + r[k], 0)
          const requests = lat.length + sum('limited') + sum('errors') + sum('timeouts')
          total += requests
          const tick = {
            elapsed: (now() - start) / 1000,
            seconds: (now() - stamp) / 1000,
            works,
            ...(await size()),
            rss: memory.rss / mib,
            heap: memory.heapUsed / mib,
            fd: (await readdir('/proc/self/fd')).length,
            lag: lag.percentile(99) / 1e6,
            requests,
            errors: sum('errors'),
            timeouts: sum('timeouts'),
            limited: sum('limited'),
            queries: metrics.reduce((n, r) => n + r.queries, 0),
            p: times(lat),
            backup,
          }
          console.log('TICK37 ' + JSON.stringify(tick))
          metrics.length = 0
          stamp = now()
          lag.reset()
          next += 60000
          if (tick.elapsed >= 1800) break
        }
        await delay(6000)
      } while (next <= 1860000)
      assert.ok(backup)
      console.log(
        'RESULT37 ' + JSON.stringify({ works, total, backup, elapsed: (now() - start) / 1000 }),
      )
      return
    }
    const samples = []
    for (const users of [1, 10, 25, 50]) {
      const start = await calls()
      console.log('READ37', scenario, users)
      const stats = await driver('read', users)
      samples.push({ users, queries: (await calls()) - start - 1, metrics: summarize(stats) })
    }
    const startCalls = await calls()
    await driver('begin', 10)
    let start = now()
    const copy = await capture(source(ctx), env.root)
    const backup = now() - start
    const during = summarize(await driver('finish'))
    const duringQueries = (await calls()) - startCalls - 1
    start = now()
    await recover(
      env.config,
      env.root,
      copy.m.id,
      env.target(async ({ query }) => {
        const r = (
          await query(
            'select (select count(*) from works) as works,(select count(*) from media_files) as objects,(select count(*) from library_receipts) as receipts',
          )
        ).rows[0]
        assert.equal(Number(r.works), works)
        assert.equal(Number(r.objects), baseline.objects)
        assert.equal(Number(r.receipts), 16)
      }),
    )
    const restore = now() - start
    let publication = null
    if (extension) {
      process.env.NDV_DEV_API = origin
      const send = client(extension.key)
      const draft = await produce(q, 'one')
      start = now()
      const { id } = await send('prepare', draft.input)
      await stage(send, draft)
      const { reviewId } = await send(id + '/inspect')
      const confirm = { confirm: 'APPROVE-TEST-' + reviewId }
      await send(id + '/approve', confirm)
      await send(id + '/commit', confirm)
      const visible = await (await fetch(url)).json()
      assert.ok(visible.catalog.releases.some((r) => r.id === draft.input.entry.release.id))
      publication = now() - start
    }
    const rateProbe = extension ? await driver('limit', 250) : null
    console.log(
      'RESULT37 ' +
        JSON.stringify(
          {
            works,
            rateProbe,
            baseline,
            after: await size(),
            samples,
            during,
            duringQueries,
            backup,
            restore,
            publication,
            rss: process.resourceUsage().maxRSS / 1024,
          },
          (_, v) => (typeof v === 'number' ? +v.toFixed(3) : v),
        ),
    )
  } finally {
    lag.disable()
    await api.close()
  }
}
try {
  const data = dir
    ? await synthetic(
        scenario === 'unique' ? 24 : scenario === 'unique100' ? 100 : Number(scenario),
        dir,
        template,
      )
    : live
  if (scenario.startsWith('unique')) await textured(data, dir)
  await lab((env) => fixture((ctx) => run(ctx, env, data), data, dir ?? undefined))
} finally {
  if (dir) await rm(dir, { recursive: true, force: true })
}
