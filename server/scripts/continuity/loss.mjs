// Two independent CI processes and two throw-away PostgreSQL containers.
// The test oracle is opened only AFTER recover has validated the foreign generation.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { readFile, readdir } from 'node:fs/promises'
import { approved } from '../migration/source.mjs'
import { fixture, review } from '../migration/fixture.mjs'
import { migrate } from '../migration/engine.mjs'
import { lab, source } from '../backup/lab.mjs'
import { digest, write, exists, verify } from '../backup/vault.mjs'
import { tables } from '../backup/snapshot.mjs'
import { recover } from '../backup/restore.mjs'
import { serveStack, origin, fromApp } from '../account-stack.mjs'
import { enable, produce, stage, client } from '../publication/producer.mjs'
import { sandbox } from '../publication/service.mjs'
import { identity } from '../../test/identity-http.mjs'
import { account, op, path, post } from '../../test/library-http.mjs'
import { cycle } from './cycle.mjs'
import { transport, retrieve } from './store.mjs'
const env = process.env
const oracle = join(env.NDV_LOSS, 'oracle')
const pins = join(env.NDV_LOSS, 'pins')
const evidence = env.NDV_EVIDENCE
const remote = await transport(env.NDV_REMOTE_CONFIG, 'mock:drill')
const system = async (ctx) =>
  (await ctx.query('select system_identifier::text as id from pg_control_system()')).rows[0].id
const allocator = async (ctx) =>
  (await ctx.query('select next_id from work_allocator')).rows[0].next_id
const projection = async () =>
  (await (await fetch(env.NDV_DEV_API + '/api/v1/catalog')).json()).catalog
const hash = (x) => digest(JSON.stringify(x))
async function publish(ctx, key, serial) {
  const send = client(key)
  const draft = await produce(ctx.query, 'one', serial)
  assert.equal(String(draft.input.entry.works[0].id), await allocator(ctx))
  const { id } = await send('prepare', draft.input)
  await stage(send, draft)
  const { reviewId } = await send(id + '/inspect')
  const body = { confirm: 'APPROVE-TEST-' + reviewId }
  await send(id + '/approve', body)
  const result = await send(id + '/commit', body)
  assert.deepEqual(await send(id + '/commit', body), result)
  return async () =>
    assert.equal(
      (await send(id + '/rollback', { confirm: 'WITHDRAW-TEST-' + reviewId })).state,
      'Withdrawn',
    )
}
async function captureSource({ root }) {
  const s = await approved()
  const viewers = []
  const ids = s.data.works
    .slice(0, 3)
    .reverse()
    .map((w) => w.id)
  await fixture(async (ctx) => {
    await migrate(ctx, 'apply', await review(ctx))
    await identity({ ...ctx.runtime, media: ctx.media }, async (http) => {
      for (const username of ['dawn', 'dusk']) {
        const password = randomUUID()
        const a = await account(http, username, undefined, password)
        const mutation = op('0', { type: 'save', ids })
        const receipt = await a.execute(mutation)
        await a.apply({ type: 'createFolder', name: 'Garden', ids })
        await a.apply({ type: 'createFolder', name: 'Night', ids: ids.slice(1) })
        const pending = await a.apply({ type: 'bookmark', releaseId: s.data.releases[0].id })
        viewers.push({
          username,
          password,
          cookie: a.cookie,
          mutation,
          receipt,
          pending,
          library: await a.read(),
        })
      }
    })
    await serveStack(
      ctx,
      async ({ key }) => {
        await publish(ctx, key, 1)
        const storage = await ctx.store.identity()
        const before = await projection()
        const state = await cycle({
          config: source(ctx),
          root,
          storage,
          remote,
          recipient: env.NDV_RECIPIENT,
          pins,
        })
        const m = await verify(root, state.id, tables)
        assert.equal(m.tables.catalog_origin.rows, 1)
        assert.equal(m.tables.users.rows, 2)
        assert.equal(m.tables.rehearsal.rows, 1)
        assert.ok(await exists(join(pins, m.id + '.pin')))
        await write(
          oracle,
          JSON.stringify({
            viewers,
            original: ctx.media,
            vault: root,
            projection: hash(before),
            allocator: await allocator(ctx),
            cluster: await system(ctx),
            objects: m.objects.length,
            rows: m.tables.library_receipts.rows,
            revision: m.revision,
            snapshot: m.created,
            confirmed: state.receipt.verified,
            backupMs: state.durationMs,
          }),
        )
      },
      enable,
    )
  })
}
async function browserChecks(work) {
  const { chromium, expect } = fromApp('@playwright/test')
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      reducedMotion: 'reduce',
    })
    page.setDefaultTimeout(20000)
    await page.route('**/*', (route) =>
      new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort(),
    )
    await page.goto(origin + '/#/collections/steel-flame-and-sunlight')
    await expect(
      page.getByRole('heading', { name: 'Steel, Flame and Sunlight', exact: true }),
    ).toBeVisible()
    await page.waitForLoadState('networkidle')
    await page.screenshot({ path: join(evidence, 'collection.png'), animations: 'disabled' })
    await page.goto(origin + '/#/wallpapers?art=' + work.slug)
    const button = page.locator('.editor [data-act=jpg]')
    await expect(button).toBeEnabled()
    await expect(page.locator('.editor a[download]')).toHaveAttribute(
      'href',
      work.variants.download.url,
    )
    await page.screenshot({ path: join(evidence, 'preview.png'), animations: 'disabled' })
    const [webp] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('.editor a[download]').click(),
    ])
    assert.ok(
      work.variants.download.url.endsWith(digest(await readFile(await webp.path())) + '.webp'),
    )
    const [jpg] = await Promise.all([page.waitForEvent('download'), button.click()])
    assert.match(jpg.suggestedFilename(), /\.jpg$/i)
    assert.equal((await readFile(await jpg.path())).readUInt16BE(), 0xffd8)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(origin + '/#/wallpapers')
    await expect(page.locator('.editor')).toHaveCount(0)
    await page.waitForLoadState('networkidle')
    await page.screenshot({ path: join(evidence, 'gallery.png'), animations: 'disabled' })
  } finally {
    await browser.close()
  }
}
async function restoreHost({ config, target, root }) {
  const start = Number(env.NDV_LOST_AT)
  assert.ok(Date.now() >= start)
  const stamp = { newClusterAndBootstrapMs: Date.now() - start }
  const pointers = await readdir(pins)
  assert.equal(pointers.length, 1)
  const { id, pin, storage } = JSON.parse(await readFile(join(pins, pointers[0]), 'utf8'))
  assert.deepEqual(await readdir(root), [])
  const retrieved = await retrieve(root, remote, id, pin, env.NDV_IDENTITY_FILE, storage)
  const loaded = Date.now()
  stamp.retrieveMs = loaded - start - stamp.newClusterAndBootstrapMs
  await recover(config, root, id, {
    ...target(async (ctx) => {
      stamp.restoreMs = Date.now() - loaded
      const ref = JSON.parse(await readFile(oracle, 'utf8'))
      assert.ok(!(await exists(ref.original)) && !(await exists(ref.vault)))
      assert.notEqual(ctx.media, ref.original)
      const destination = await system(ctx)
      assert.notEqual(destination, ref.cluster)
      assert.equal(await ctx.store.identity(), storage)
      assert.equal(await allocator(ctx), ref.allocator)
      assert.equal(retrieved.objects, ref.objects)
      assert.equal(retrieved.revision, ref.revision)
      const s = await approved()
      const login = Date.now()
      await identity({ ...ctx.runtime, media: ctx.media }, async (http) => {
        for (const v of ref.viewers) {
          await http.expect(401, 'me', undefined, v.cookie)
          const { cookie } = await http.expect(200, 'auth/login', {
            username: v.username,
            password: v.password,
          })
          const read = async () =>
            JSON.parse((await http.expect(200, path, undefined, cookie)).data)
          assert.deepEqual(await read(), v.library)
          assert.deepEqual(
            JSON.parse((await http.expect(200, post, v.mutation, cookie)).data),
            v.receipt,
          )
          await http.expect(
            200,
            post,
            op(v.library.revision, { type: 'undo', target: v.pending.operationId }),
            cookie,
          )
          assert.deepEqual((await read()).bookmarks, [])
        }
      })
      stamp.accountsMs = Date.now() - login
      const boot = Date.now()
      await serveStack(
        ctx,
        async ({ key }) => {
          const api = env.NDV_DEV_API
          assert.ok((await fetch(api + '/health/ready')).ok)
          const before = await projection()
          assert.equal(hash(before), ref.projection)
          assert.deepEqual(
            before.works.map((w) => w.slug).slice(0, -1),
            s.data.works.map((w) => w.slug),
          )
          const steel = before.releases.find((r) => r.title === 'Steel, Flame and Sunlight')
          assert.equal(steel.members.length, 4)
          assert.ok(!before.releases.some((r) => r.id === 'winter-watch'))
          for (const entry of s.reserved)
            assert.equal(
              (await fetch(api + '/api/v1/' + entry.kind + '/' + entry.slug)).status,
              404,
            )
          for (const w of before.works)
            for (const variant of Object.values(w.variants)) {
              const r = await fetch(api + variant.url)
              assert.equal(r.status, 200)
              assert.equal(r.headers.get('content-type'), 'image/webp')
              assert.ok(variant.url.endsWith(digest(Buffer.from(await r.arrayBuffer())) + '.webp'))
            }
          stamp.startAndMediaMs = Date.now() - boot
          stamp.readyMs = Date.now() - start
          const check = Date.now()
          await browserChecks(before.works[0])
          stamp.browserMs = Date.now() - check
          const release = Date.now()
          const withdraw = await publish(ctx, key, 2)
          assert.equal((await projection()).works.length, before.works.length + 1)
          await withdraw()
          assert.deepEqual(await projection(), before)
          stamp.publicationMs = Date.now() - release
          const result = {
            ...stamp,
            totalMs: Date.now() - start,
            sourceCluster: digest(ref.cluster).slice(0, 16),
            targetCluster: digest(destination).slice(0, 16),
            sourcePathsAbsent: true,
            emptyVault: true,
            storageRetained: true,
            backupMs: ref.backupMs,
            snapshotLagMs: Date.parse(ref.confirmed) - Date.parse(ref.snapshot),
            lossGapMs: start - Date.parse(ref.snapshot),
            revision: ref.revision,
            objects: ref.objects,
            servedWebPs: before.works.length * 3,
            works: before.works.length,
            allocator: ref.allocator,
            accounts: ref.viewers.length,
            receipts: ref.rows,
            projection: ref.projection,
          }
          await write(join(evidence, 'recovery.json'), JSON.stringify(result, null, 2))
          console.log('RECOVERY', JSON.stringify(result))
        },
        (context) => sandbox(context, 'synthetic-only', true),
      )
    }),
    retain: true,
  })
}
try {
  assert.equal(env.NDV_LAB, 'offline-fixtures')
  await lab(process.argv[2] === 'source' ? captureSource : restoreHost)
} catch (e) {
  // No private assertion values, paths, credentials, cookies or HTTP dumps in CI.
  console.error(
    'Drill failed',
    e.name,
    e.code,
    e.stack
      ?.split('\n')
      .filter((l) => l.trim().startsWith('at '))
      .slice(0, 8)
      .join('\n'),
  )
  process.exitCode = 1
}
