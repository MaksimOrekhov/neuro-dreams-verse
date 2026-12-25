import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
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
assert.ok(['internal', '100', '1000', '10000', 'unique', 'soak'].includes(scenario))
const dir = ['internal', 'soak'].includes(scenario)
  ? null
  : await mkdtemp(resolve('node_modules/pressure-'))
const url = origin + '/api/v1/catalog'
async function auth(path, body) {
  const start = now()
  const res = await fetch(origin + '/api/v1/auth/' + path, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', 'x-ndv-request': '1' },
    body: JSON.stringify(body),
  })
  await res.arrayBuffer()
  assert.equal(res.status, path === 'register' ? 202 : 200)
  return now() - start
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
        'select pg_database_size(current_database()) as db,sum(bytes) as media from media_files',
      )
    ).rows[0]
    return [Number(r.db) / mib, Number(r.media) / mib]
  }
  assert.ok((await ctx.sync({ apply: true })).ready)
  const baseline = await size()
  const extension = scenario === 'internal' ? await enable(ctx) : null
  const api = await createApplication(
    { ...ctx.runtime, media: ctx.media, identity: true, origin, publicationSandbox: !!extension },
    () => {},
    extension?.modules,
  )
  try {
    await api.listen(4198, '127.0.0.1')
    const body = { username: 'reader', password: randomUUID() }
    await auth('register', body)
    const logins = []
    for (let i = 0; i < 5; i++) logins.push(await auth('login', body))
    const first = await fetch(url)
    assert.equal(first.status, 200)
    const tag = first.headers.get('etag')
    const { catalog } = await first.json()
    assert.equal(catalog.works.length, data.works.length)
    const load = async (users, rounds) => {
      const http = [],
        ttfb = []
      let errors = 0,
        timeouts = 0
      const start = await calls()
      await Promise.all(
        Array.from({ length: users }, async (_, i) => {
          for (let j = 0; j < rounds; j++) {
            const w = catalog.works[(i + j) % catalog.works.length]
            for (const media of [false, true]) {
              const t = now()
              try {
                const res = await fetch(media ? origin + w.variants.download.url : url, {
                  signal: AbortSignal.timeout(15000),
                  headers: media ? {} : { 'if-none-match': tag },
                })
                const ready = now()
                let bytes = 0
                if (res.body) for await (const chunk of res.body) bytes += chunk.length
                if (
                  media
                    ? res.status !== 200 || bytes !== w.variants.download.bytes
                    : res.status !== 304
                )
                  errors++
                else if (media) ttfb.push(ready - t)
                else http.push(now() - t)
              } catch (e) {
                if (e.name === 'TimeoutError') timeouts++
                else errors++
              }
            }
          }
        }),
      )
      return {
        users,
        requests: users * rounds * 2,
        http: times(http),
        ttfb: times(ttfb),
        queries: (await calls()) - start - 1,
        errors,
        timeouts,
      }
    }
    if (scenario === 'soak') {
      const start = now()
      let requests = 0,
        errors = 0,
        timeouts = 0,
        queries = 0,
        next = 0
      const latencies = []
      do {
        const r = await load(10, 1)
        requests += r.requests
        errors += r.errors
        timeouts += r.timeouts
        queries += r.queries
        latencies.push(r.http[1])
        if (now() - start >= next) {
          console.log(
            'STABILITY',
            Math.round((now() - start) / 1000),
            requests,
            errors,
            timeouts,
            process.memoryUsage().rss,
          )
          next += 60000
        }
        await delay(5000)
      } while (now() - start < 1800000)
      assert.equal((await fetch(url)).headers.get('etag'), tag)
      console.log(
        'RESULT37 ' +
          JSON.stringify({
            scenario,
            elapsed: (now() - start) / 1000,
            requests,
            errors,
            timeouts,
            queries,
            maxBatchP95: Math.max(...latencies),
            rss: process.resourceUsage().maxRSS / 1024,
          }),
      )
      assert.equal(errors + timeouts, 0)
      return
    }
    const samples = []
    for (const n of [1, 10, 25, 50]) samples.push(await load(n, n === 1 ? 20 : 3))
    let start = now(),
      backup
    const [copy, during] = await Promise.all([
      capture(source(ctx), env.root).then((r) => {
        backup = now() - start
        return r
      }),
      load(10, 1),
    ])
    start = now()
    await recover(
      env.config,
      env.root,
      copy.m.id,
      env.target(async () => {}),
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
      publication = now() - start
    }
    console.log(
      'RESULT37 ' +
        JSON.stringify(
          {
            scenario,
            works: data.works.length,
            baseline,
            after: await size(),
            login: times(logins),
            samples,
            during,
            backup,
            restore,
            publication,
            rss: process.resourceUsage().maxRSS / 1024,
          },
          (_, v) => (typeof v === 'number' ? +v.toFixed(3) : v),
        ),
    )
    for (const s of [...samples, during]) assert.equal(s.errors + s.timeouts, 0)
  } finally {
    await api.close()
  }
}
try {
  const data = dir
    ? await synthetic(scenario === 'unique' ? 24 : Number(scenario), dir, template)
    : live
  if (scenario === 'unique') await textured(data, dir)
  await lab((env) => fixture((ctx) => run(ctx, env, data), data, dir ?? undefined))
} finally {
  if (dir) await rm(dir, { recursive: true, force: true })
}
