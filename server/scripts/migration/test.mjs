import test from 'node:test'
import { Readable } from 'node:stream'
import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, readFile, rm, writeFile, rename } from 'node:fs/promises'
import { LocalStorage } from '../../src/media/local.ts'
import { createApplication } from '../../src/application.ts'
import { mediaUrl } from '../../src/media/url.ts'
import { synthetic } from '../../test/synthetic.mjs'
import { identity } from '../../test/identity-http.mjs'
import { account, op, path, post } from '../../test/library-http.mjs'
import { serveStack } from '../account-stack.mjs'
import { client, enable, produce, stage } from '../publication/producer.mjs'
import { lab, source } from '../backup/lab.mjs'
import { capture } from '../backup/snapshot.mjs'
import { recover } from '../backup/restore.mjs'
import { importCatalog } from '../catalog/import.mts'
import { syncMedia } from '../catalog/media.mts'
import { approved, inspectSource, ledger } from './source.mjs'
import { migrate } from './engine.mjs'
import { fixture, review } from './fixture.mjs'

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const hidden = async (ctx) => {
  const result = await ctx.pool.query(
    'select (select count(*) from works)+(select count(*) from published_media)+(select count(*) from catalog_publication)+(select count(*) from catalog_revisions) as n',
  )
  assert.equal(result.rows[0].n, '0')
}
async function publicCheck(ctx, s) {
  const app = await createApplication({ ...ctx.runtime, media: ctx.media }, () => {})
  try {
    await app.listen(0, '127.0.0.1')
    const base = await app.getUrl()
    const get = (p) => fetch(base + p, { redirect: 'error' })
    const result = await (await get('/api/v1/catalog')).json()
    const expected = structuredClone(s.data)
    for (const w of expected.works)
      for (const [role, file] of Object.entries(w.variants)) {
        const digest = s.media.get(file.url).sha256
        const url = mediaUrl(w.id, role, file.version, digest)
        w.variants[role] = { ...file, url }
        const response = await get(url)
        assert.equal(response.status, 200)
        assert.equal(response.headers.get('content-type'), 'image/webp')
        assert.equal(sha(Buffer.from(await response.arrayBuffer())), digest)
      }
    assert.deepEqual(result.catalog, expected)
    for (const item of s.reserved) {
      assert.equal((await get('/api/v1/' + item.kind + '/' + item.slug)).status, 404)
      if (item.kind === 'works')
        assert.equal(
          (await get(mediaUrl(Number(item.public_id), 'download', 1, s.rows[0].sha256))).status,
          404,
        )
    }
    return result
  } finally {
    await app.close()
  }
}

test('verified plan required, interrupted stream and rolled-back SQL remain invisible, concurrent apply and retry', () =>
  fixture(async (ctx) => {
    const s = await approved()
    const plan = await migrate(ctx, 'plan')
    const options = await review(ctx)
    const apply = (c = ctx, o = options) => migrate(c, 'apply', o)
    await assert.rejects(apply(ctx, {}), /review_required/)
    await assert.rejects(apply(ctx, { report: plan, expect: plan.token }), /review_required/)
    await assert.rejects(
      apply(ctx, { report: { ...plan, result: 'verified' }, expect: plan.token }),
      /review_required/,
    )
    await assert.rejects(apply(ctx, { ...options, expect: '0'.repeat(64) }), /review_required/)
    const edited = structuredClone(options)
    edited.report.plan.disk.mediaBytes = 0
    await assert.rejects(apply(ctx, edited), /review_required/)
    const low = { ...ctx, free: async () => 0 }
    assert.equal((await migrate(low, 'plan')).result, 'blocked')
    await assert.rejects(apply(low), /insufficient_space/)
    await hidden(ctx)
    const changed = structuredClone(s.data)
    changed.works[0].title = 'Changed title'
    await assert.rejects(
      apply({ ...ctx, load: () => inspectSource({ data: changed, archive: s.archive }) }),
      /stale_plan/,
    )
    const marker = join(ctx.media, '.ndv-media')
    const original = await readFile(marker)
    await writeFile(marker, 'ndv:1:' + randomUUID() + '\n')
    await assert.rejects(apply(), /stale_plan/)
    await writeFile(marker, original)
    const peer = await ctx.pool.connect()
    try {
      let calls = 0
      class Interrupted extends LocalStorage {
        async stage(file, stream) {
          if (++calls === 2) {
            await hidden(ctx)
            await assert.rejects(apply({ ...ctx, client: peer }), /migration_busy/)
            return super.stage(
              file,
              Readable.from(
                (async function* () {
                  for await (const chunk of stream) {
                    yield chunk.subarray(0, 128)
                    throw Error('interrupted')
                  }
                })(),
              ),
            )
          }
          return super.stage(file, stream)
        }
      }
      await assert.rejects(apply({ ...ctx, store: new Interrupted(ctx.media) }), /interrupted/)
      await hidden(ctx)
      const partial = await migrate(ctx, 'plan')
      assert.equal(partial.plan.copy.length, s.objects.size - 1)
      assert.equal(
        partial.plan.disk.mediaBytes,
        plan.plan.disk.mediaBytes - s.objects.values().next().value.bytes,
      )
      await assert.rejects(
        apply({
          ...ctx,
          load: async () => ({
            ...s,
            check: () => {
              throw Error('source_changed')
            },
          }),
        }),
        /source_changed/,
      )
      await hidden(ctx)
      const staged = await migrate(ctx, 'plan')
      assert.equal(staged.plan.disk.mediaBytes, 0)
      assert.ok(staged.plan.disk.databaseEstimate > 0)
      const result = await apply()
      assert.equal(result.created, 0)
      assert.equal((await apply()).result, 'unchanged')
      assert.equal((await apply(ctx, await review(ctx))).revision, result.revision)
      await assert.rejects(importCatalog(ctx.client, s.data, { apply: true }), /cutover/)
      await assert.rejects(syncMedia(ctx.query, ctx.store, { apply: true }), /migration_managed/)
      assert.equal((await migrate(ctx, 'reconcile')).projection, result.projection)
      const before = await publicCheck(ctx, s)
      const key = s.rows[0].sha256
      const file = join(ctx.media, 'objects', key.slice(0, 2), key.slice(2, 4), key + '.webp')
      const bytes = await readFile(file)
      await rename(file, file + '.held')
      await assert.rejects(apply(), /published_media_missing/)
      await writeFile(file, Buffer.alloc(bytes.length))
      await assert.rejects(migrate(ctx, 'reconcile'))
      await assert.rejects(apply())
      assert.deepEqual(await readFile(file), Buffer.alloc(bytes.length))
      await rm(file)
      await rename(file + '.held', file)
      await ctx.query('begin')
      try {
        await ctx.query('alter table catalog_publication disable trigger immutable_publication')
        await ctx.query("update catalog_publication set manifest='{}'")
        const { inspectDatabase } = await import('./database.mjs')
        await assert.rejects(inspectDatabase(ctx.client, s, ctx.media, await ctx.store.identity()))
      } finally {
        await ctx.query('rollback')
      }
      const failed = await ctx.pool.connect()
      failed.release(true)
      await assert.rejects(apply({ ...ctx, client: failed }))
      assert.deepEqual(await publicCheck(ctx, s), before)
      assert.equal((await migrate(ctx, 'reconcile')).revision, result.revision)
    } finally {
      peer.release()
    }
  }))

test('source WebP checks, independent ID and slug conflicts, shared object, stale destination', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ndv-alias-'))
  try {
    const data = await synthetic(3, root)
    const archive = { revision: 'shared', history: [] }
    const load = () => inspectSource({ data, archive, root })
    const file = join(root, data.works[0].variants.thumb.url)
    const bytes = await readFile(file)
    await rename(file, file + '.held')
    await assert.rejects(load(), /Media verification/)
    await writeFile(file, Buffer.alloc(bytes.length))
    await assert.rejects(load(), /Media verification/)
    await rm(file)
    await rename(file + '.held', file)
    const work = data.works[0]
    assert.throws(
      () => ledger(data, [{ works: [{ ...work, slug: 'reserved' }], releases: [] }]),
      /id_conflict/,
    )
    assert.throws(
      () => ledger(data, [{ works: [{ ...work, id: 999 }], releases: [] }]),
      /slug_conflict/,
    )
    await fixture(async (ctx) => {
      const options = await review(ctx)
      assert.equal(options.report.plan.disk.mediaBytes, bytes.length)
      const result = await migrate(ctx, 'apply', options)
      assert.equal(result.created, 1)
      assert.equal((await migrate(ctx, 'verify')).plan.source.unique, 1)
      await publicCheck(ctx, await load())
    }, load)
    await fixture(async (ctx) => {
      const options = await review(ctx)
      await ctx.query("insert into catalog_identities(kind,public_id,slug) values('works',$1,$2)", [
        work.id,
        work.slug,
      ])
      await assert.rejects(migrate(ctx, 'apply', options), /unmanaged_destination/)
      await hidden(ctx)
      assert.equal((await ctx.query('select slug from catalog_identities')).rows[0].slug, work.slug)
    }, load)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('separate disks: volatile free space, stale destination, reduced capacity and zero-cost retry', () =>
  fixture(async (ctx) => {
    let remaining = Math.max(50 * 2 ** 20, (await ctx.load()).summary.bytes + 1)
    const target = {
      ...ctx,
      dbVolume: 'isolated-database',
      fsIdentity: async (path) => ({ device: path === ctx.media ? '1' : '2', directory: '1' }),
      free: async (path) => (path === ctx.media ? remaining : 500 * 2 ** 20),
    }
    const plan = await migrate(target, 'plan')
    assert.equal(plan.result, 'planned')
    assert.equal(plan.capacity.storageLayout, 'separate')
    remaining--
    const expect = plan.token
    const report = await migrate(target, 'verify', { report: plan, expect })
    assert.equal(report.token, expect)
    const apply = (c) => migrate(c, 'apply', { report, expect })
    await assert.rejects(apply({ ...target, dbVolume: 'other-database' }), /stale_plan/)
    await assert.rejects(
      apply({
        ...target,
        fsIdentity: async (path) => ({ device: path === ctx.media ? '1' : '3', directory: '1' }),
      }),
      /stale_plan/,
    )
    await assert.rejects(
      apply({
        ...target,
        fsIdentity: async () => ({ device: '1', directory: '1' }),
        free: () => 500 * 2 ** 20,
      }),
      /stale_plan/,
    )
    remaining = plan.plan.disk.mediaBytes - 1
    await assert.rejects(apply(target), /insufficient_space/)
    await hidden(ctx)
    assert.equal((await migrate(target, 'plan')).plan.copy.length, plan.plan.copy.length)
    remaining++
    const result = await apply(target)
    const empty = { ...target, free: () => 0 }
    const retry = await apply(empty)
    assert.equal(retry.revision, result.revision)
    assert.equal(retry.result, 'unchanged')
    assert.equal(retry.created, 0)
    const check = await migrate(empty, 'reconcile')
    assert.equal(check.capacity.media.requiredBytes, 0)
    assert.equal(check.capacity.database.requiredBytes, 0)
    assert.equal(check.capacity.sufficient, true)
  }))

test('NDV-036 recovers approved catalog, sessions revoked, library receipts, Undo, NDV-035 publish and selective withdrawal', () =>
  lab(async ({ root, config, target }) => {
    const s = await approved()
    const viewers = []
    const work = s.data.works[0].id
    const releaseId = s.data.releases[0].id
    const { m, before } = await fixture(async (ctx) => {
      await migrate(ctx, 'apply', await review(ctx))
      await identity({ ...ctx.runtime, media: ctx.media }, async (http) => {
        for (const username of ['dawn', 'dusk']) {
          const password = randomUUID()
          const a = await account(http, username, undefined, password)
          const mutation = op('0', { type: 'save', ids: [work] })
          const receipt = await a.execute(mutation)
          await a.apply({ type: 'createFolder', name: 'Garden', ids: [work] })
          const pending = await a.apply({ type: 'bookmark', releaseId })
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
      const before = await publicCheck(ctx, s)
      return { ...(await capture(source(ctx), root)), before }
    })
    assert.equal(m.tables.catalog_origin.rows, 1)
    await recover(config, root, m.id, {
      ...target(async (ctx) => {
        assert.equal(await ctx.store.identity(), m.storage)
        const c = await ctx.pool.connect()
        try {
          assert.equal(
            (await migrate({ ...ctx, client: c, load: approved }, 'reconcile')).revision,
            m.revision,
          )
        } finally {
          c.release()
        }
        assert.deepEqual(await publicCheck(ctx, s), before)
        await identity({ ...ctx.runtime, media: ctx.media }, async (http) => {
          for (const v of viewers) {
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
        await serveStack(
          ctx,
          async ({ key }) => {
            const send = client(key)
            const draft = await produce(ctx.query, 'one')
            const { entry } = draft.input
            assert.equal(String(entry.works[0].id), s.nextId)
            assert.equal(
              entry.release.number,
              Math.max(...s.identities.map((i) => i.release_number)) + 1,
            )
            const { id } = await send('prepare', draft.input)
            await stage(send, draft)
            const { reviewId } = await send(id + '/inspect')
            const confirm = { confirm: 'APPROVE-TEST-' + reviewId }
            await send(id + '/approve', confirm)
            const pub = await send(id + '/commit', confirm)
            assert.deepEqual(await send(id + '/commit', confirm), pub)
            const read = async () =>
              (await (await fetch(process.env.NDV_DEV_API + '/api/v1/catalog')).json()).catalog
            const added = (await read()).works.at(-1)
            assert.equal(added.slug, entry.works[0].slug)
            assert.equal(
              (await send(id + '/rollback', { confirm: 'WITHDRAW-TEST-' + reviewId })).state,
              'Withdrawn',
            )
            assert.deepEqual(await read(), before.catalog)
            assert.equal(
              (await fetch(process.env.NDV_DEV_API + added.variants.download.url)).status,
              404,
            )
            assert.ok(
              BigInt((await ctx.query('select next_id from work_allocator')).rows[0].next_id) >
                BigInt(s.nextId),
            )
          },
          enable,
        )
      }),
      retain: true,
    })
  }))
