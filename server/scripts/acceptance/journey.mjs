/* global window */
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { randomUUID, randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { settings } from '../../src/bootstrap.ts'
import { migrate, runtimeRole } from '../../src/db/migrate.ts'
import { LocalStorage } from '../../src/media/local.ts'
import { live } from '../../../app/src/content/live.ts'
import { importCatalog } from '../catalog/import.mts'
import { syncMedia } from '../catalog/media.mts'
import { origin, serveStack, fromApp } from '../account-stack.mjs'
import { client, produce, stage } from '../publication/producer.mjs'
import { sandbox } from '../publication/service.mjs'
import { preview } from '../publication/review.mjs'
import { adminPool, capture, tables } from '../backup/snapshot.mjs'
import { source } from '../backup/lab.mjs'
import { recover } from '../backup/restore.mjs'
import { privateRoot, verify, exists } from '../backup/vault.mjs'
import { expected } from '../backup/expectations.mjs'
import { gallery, corrupt } from './gallery.mjs'
import { profiles } from './profiles.mjs'
const { chromium, expect } = fromApp('@playwright/test')
const config = settings(),
  phase = process.argv[2]
assert.match(process.env.NDV_ACCEPTANCE, /^ndv37-[a-f0-9]{20}$/)
assert.deepEqual(
  [config.database.host, config.database.port, config.database.database, config.media],
  ['127.0.0.1', 55432, 'ndv_test', '/state/media'],
)
assert.ok(['source', 'resume', 'recover'].includes(phase))
const root = '/vault/copies',
  proof = '/vault/probe.json',
  runtimeFile = '/state/runtime.json'
const write = (path, data) => writeFile(path, JSON.stringify(data), { mode: 0o600, flag: 'wx' })
const read = async (path) => JSON.parse(await readFile(path, 'utf8'))
const state = phase === 'source' ? {} : await read(proof)
const status = async (path) =>
  (
    await fetch(origin + path, {
      method: path.startsWith('/media/') ? 'HEAD' : 'GET',
      signal: AbortSignal.timeout(12000),
    })
  ).status
async function catalog() {
  const r = await fetch(origin + '/api/v1/catalog')
  assert.equal(r.status, 200)
  return (await r.json()).catalog
}
async function signal(name) {
  console.log(name)
  const start = performance.now()
  while (!(await exists('/state/' + name))) {
    assert.ok(performance.now() - start < 90000, name + ' timeout')
    await delay(250)
  }
}
async function faults(ctx, { stop, start }, check) {
  const url = state.work.variants.download.url
  const key = url.slice(-69, -5)
  assert.match(key, /^[a-f0-9]{64}$/)
  for (const path of [
    ctx.media,
    ctx.media + '/objects/' + key.slice(0, 2) + '/' + key.slice(2, 4) + '/' + key + '.webp',
  ]) {
    await rename(path, path + '.off')
    try {
      assert.equal(await status(url), path === ctx.media ? 503 : 404)
    } finally {
      await rename(path + '.off', path)
    }
    await check()
  }
  console.log('Missing object and offline media recovered')
  await stop()
  assert.ok((await status('/health/ready')) >= 500)
  console.log('Restarting API')
  await start()
  await check()
  console.log('API restart verified')
  await signal('DB_OFF')
  try {
    assert.equal(await status('/health/live'), 200)
    assert.equal(await status('/health/ready'), 503)
  } finally {
    await signal('DB_ON')
  }
  await expect.poll(() => status('/health/ready'), { timeout: 30000 }).toBe(200)
  await check()
  console.log('Media, API and PostgreSQL outages recovered')
}
async function exercise(ctx) {
  return serveStack(
    ctx,
    async (stack) => {
      const browser = await chromium.launch()
      try {
        const page = await browser.newPage({ reducedMotion: 'reduce' })
        const send = client(stack.key)
        async function prepare(serial) {
          const draft = await produce(ctx.query, 'one', serial)
          const { id } = await send('prepare', draft.input)
          await stage(send, draft)
          return { id, draft }
        }
        async function approve({ id, draft }) {
          const report = await send(id + '/inspect')
          if (draft) {
            const view = await preview(report, draft.objects)
            try {
              const screen = await browser.newPage()
              await screen.goto(view.info.url)
              await screen.getByText('Inspection complete', { exact: true }).first().waitFor()
              await screen.close()
            } finally {
              view.close()
            }
          }
          const confirm = { confirm: 'APPROVE-TEST-' + report.reviewId }
          await send(id + '/approve', confirm)
          return { id, confirm }
        }
        const commit = ({ id, confirm }, status = 200) => send(id + '/commit', confirm, status)
        assert.equal(await status('/health/ready'), 200)
        if (phase === 'source') {
          await page.goto(origin + '/#/collections')
          await page.locator('.cover').first().waitFor()
          const first = await prepare(0)
          state.job = await approve(first)
          const concurrent = await prepare(1)
          const stale = await approve({ id: concurrent.id })
          // Deliberately discard the first acknowledgement and resend the same operation.
          await commit(state.job)
          state.receipt = await commit(state.job)
          await commit(stale, 409)
          state.release = first.draft.input.entry.release
          await page.evaluate(() => window.dispatchEvent(new Event('focus')))
          await page.locator('.cover strong').filter({ hasText: state.release.title }).waitFor()
          state.catalog = (
            await expected(live, undefined, [
              { entry: first.draft.input.entry, objects: first.draft.objects },
            ])
          ).visible
          state.work = state.catalog.works.at(-1)
        }
        const libraries = await profiles(browser, state, phase)
        async function check() {
          assert.deepEqual(await catalog(), state.catalog)
          assert.equal(await status(state.work.variants.download.url), 200)
          await libraries()
        }
        await check()
        await gallery(page, state.work)
        if (phase === 'source') {
          await corrupt(page, state.release.title)
          await check()
          await faults(ctx, stack, check)
          const interrupted = await prepare(2)
          state.pending = interrupted.id
          state.reserved = interrupted.draft.input.entry.works[0].id
          await check()
          await write(proof, state)
        } else if (phase === 'resume') {
          const pending = await approve({ id: state.pending })
          await commit(pending)
          assert.ok((await catalog()).works.some((w) => w.id === state.reserved))
          await send(pending.id + '/rollback', {
            confirm: pending.confirm.confirm.replace('APPROVE', 'WITHDRAW'),
          })
          await check()
          await privateRoot(root, true)
          const { m } = await capture(source(ctx), root)
          assert.equal(m.version, 2)
          await verify(root, m.id, tables)
          await write('/vault/key.json', m.id)
        } else {
          assert.deepEqual(await commit(state.job), state.receipt)
          const next = await prepare(3)
          const work = next.draft.input.entry.works[0]
          assert.ok(work.id > state.reserved)
          const nextJob = await approve(next)
          await commit(nextJob)
          const after = await catalog()
          assert.deepEqual(after.works.slice(0, -1), state.catalog.works)
          assert.equal(after.works.at(-1).id, work.id)
          await send(nextJob.id + '/rollback', {
            confirm: nextJob.confirm.confirm.replace('APPROVE', 'WITHDRAW'),
          })
          await check()
          await libraries()
        }
        console.log('Verified ' + phase)
      } finally {
        await browser.close()
      }
    },
    (c) => sandbox(c, 'synthetic-only', phase !== 'source'),
  )
}
console.log('Starting journey', phase)
const admin = adminPool(config)
try {
  if (phase === 'recover') {
    assert.ok(!(await exists(config.media)))
    assert.ok(!(await exists(runtimeFile)))
    assert.equal(
      (await admin.query("select 1 from pg_database where datname like 'fixture_%'")).rowCount,
      0,
    )
    await recover(config, root, await read('/vault/key.json'), {
      media: '/state/new',
      dbVolume: '/state',
      password: randomUUID(),
      drill: exercise,
    })
  } else {
    if (phase === 'source') {
      const name = 'fixture_' + randomBytes(10).toString('hex')
      await admin.query('CREATE DATABASE ' + name + ' TEMPLATE template0')
      await mkdir(config.media, { mode: 0o700 })
      await write(runtimeFile, { name, password: randomUUID() })
    }
    const { name, password } = await read(runtimeFile)
    assert.match(name, /^fixture_[a-f0-9]{20}$/)
    const db = { ...config.database, database: name }
    const pool = adminPool({ ...config, database: db })
    try {
      const media = config.media,
        store = new LocalStorage(media)
      const runtime = { ...config, database: { ...db, user: runtimeRole(name), password } }
      const c = await pool.connect()
      try {
        if (phase === 'source') {
          await migrate(c, media, password)
          assert.ok((await importCatalog(c, live, { apply: true })).canApply)
          await store.initialize()
          assert.ok((await syncMedia(c.query.bind(c), store, { apply: true })).ready)
        }
      } finally {
        c.release()
      }
      await exercise({ runtime, pool, query: pool.query.bind(pool), media, store })
    } finally {
      await pool.end()
    }
  }
} finally {
  await admin.end()
}
