import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { adminPool } from './snapshot.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { readFile, writeFile, unlink, rm, rename, truncate, stat } from 'node:fs/promises'
import { faultFixture, portableFixture } from './portable-fixture.mjs'
import { expected, nextId, assertArchive, assertRestored } from './expectations.mjs'
import { roles } from '../../../app/src/content/schema.ts'
import { live } from '../../../app/src/content/live.ts'
import history from '../../../app/src/content/published.json' with { type: 'json' }
import baseline from '../../test/manifest-v1.json' with { type: 'json' }
import { publicCatalog } from '../../../app/src/content/publicCatalog.ts'
import { fixture } from '../../test/media-fixture.mjs'
import { account, op, post, path } from '../../test/library-http.mjs'
import { identity } from '../../test/identity-http.mjs'
import { serveStack, origin, fromApp } from '../account-stack.mjs'
import { enable, produce, stage, client } from '../publication/producer.mjs'
import { sandbox } from '../publication/service.mjs'
import { capture, tables } from './snapshot.mjs'
import { recover } from './restore.mjs'
import { diagnostics, prune, log } from './operations.mjs'
import { lab, source } from './lab.mjs'
import { digest, verify, list, exclusive, exists, privateRoot } from './vault.mjs'

const noop = async () => {}
const fresh = (fn) =>
  lab((env) =>
    faultFixture(async (ctx, data, dir) => {
      assert.ok((await ctx.sync({ apply: true })).ready)
      const reference = await expected(data, dir)
      assert.equal(reference.objects.length, data.works.length * roles.length)
      await fn({ ...env, ctx, src: source(ctx), reference })
    }),
  )
test('reject corruption, missing media, incompatible versions and incomplete restores', () =>
  fresh(async ({ root, src, config, ctx, target, reference }) => {
    const { m } = await capture(src, root, {
      snapshot: async () => assert.ok((await ctx.sync({ apply: true })).ready),
    })
    assertArchive(m, reference)
    const dir = join(root, m.id)
    const check = () => verify(root, m.id, tables)
    const restore = (opts) => recover(config, root, m.id, { ...target(noop), ...opts })
    const key = m.objects[0].sha256
    const file = join(dir, 'media', 'objects', key.slice(0, 2), key.slice(2, 4), key + '.webp')
    await rename(file, file + '.held')
    await assert.rejects(restore(), /media_checksum/)
    await rename(file + '.held', file)
    const bytes = await readFile(file)
    await writeFile(file, Buffer.alloc(bytes.length))
    await assert.rejects(check(), /media_checksum/)
    await writeFile(file, bytes)
    const dump = join(dir, 'works.copy')
    const rows = await readFile(dump)
    await truncate(dump, 12)
    await assert.rejects(restore(), /dump_checksum/)
    await writeFile(dump, rows)
    const manifest = join(dir, 'manifest.json')
    await writeFile(manifest, '{}')
    await assert.rejects(check(), /manifest_checksum/)
    for (const [changes, reason] of [
      [{ postgres: 160000 }, /postgres_version/],
      [{ schema: 0 }, /schema/],
      [{ environment: { ...m.environment, databaseEncoding: 'LATIN1' } }, /encoding/],
      [{ portableState: '0'.repeat(64) }, /fingerprint/],
      [{}, null],
    ]) {
      const raw = JSON.stringify({ ...m, ...changes })
      await writeFile(manifest, raw)
      await writeFile(join(dir, 'COMPLETE'), digest(raw))
      if (reason) await assert.rejects(restore(), reason)
    }
    await assert.rejects(restore({ free: async () => 0 }), /space/)
    await assert.rejects(restore({ media: ctx.media }), /target/)
    await assert.rejects(recover(src, root, m.id, target(noop)), /target/)
    await assert.rejects(
      restore({
        hook: async (c) => {
          await c.end()
          throw Error('interrupted')
        },
      }),
      /interrupted/,
    )
    assert.equal(
      (await ctx.query('select count(*) from works')).rows[0].count,
      String(reference.internal.works.length),
    )
    const a = await restore({
      retain: true,
      drill: async (r) => assert.equal(await r.store.identity(), m.storage),
    })
    const b = await restore({
      drill: async (r) => assert.notEqual(await r.store.identity(), m.storage),
    })
    assert.notEqual(a.database, b.database)
    assert.equal(a.revision, b.revision)
  }))
test('lost connection, interrupted backup, diagnostics, vault mutex, rotation and confirmed prune', () =>
  fresh(async ({ root, src, config, target }) => {
    await assert.rejects(privateRoot(process.cwd()), /overlap/)
    await exclusive(root, () => assert.rejects(exclusive(root, noop), /vault_busy/))
    await assert.rejects(
      capture(src, root, {
        snapshot: async (c) => {
          await c.end()
          await c.query('select 1')
        },
      }),
    )
    await assert.rejects(
      capture(src, root, {
        snapshot: () => {
          throw Error('interrupt')
        },
      }),
    )
    assert.equal((await list(root)).length, 0)
    const first = (await capture(src, root)).m
    await recover(config, root, first.id, target(noop))
    await capture(src, root)
    await capture(src, root)
    const health = await diagnostics(src, root)
    assert.ok(health.media && health.postgres && health.migrations && health.lastDrill)
    assert.equal(health.orphans, 0)
    const dry = await prune(root, 1)
    assert.equal(dry.candidates.length, 1)
    assert.ok(!dry.candidates.includes(first.id))
    await assert.rejects(prune(root, 1, 'wrong'), /confirmation/)
    const unrelated = join(root, dry.candidates[0], 'keep-me')
    await writeFile(unrelated, 'private')
    await assert.rejects(prune(root, 1, dry.token), /unexpected_file/)
    assert.equal(await readFile(unrelated, 'utf8'), 'private')
    await unlink(unrelated)
    assert.equal((await prune(root, 1, dry.token)).removed, 1)
    assert.equal((await list(root)).length, 2)
    await verify(root, first.id, tables)
    const logfile = join(root, 'operations.jsonl')
    await writeFile(logfile, Buffer.alloc(1024 ** 2))
    await log(root, { code: 'ok' })
    assert.equal((await stat(logfile + '.1')).size, 1024 ** 2)
  }))
// Exercise both object inventories through the actual CLI.
const current = (run) =>
  lab((env) =>
    fixture(async (ctx) => {
      assert.ok((await ctx.sync({ apply: true })).ready)
      await run({ ...env, src: source(ctx), reference: await expected(live) })
    }, live),
  )
for (const [name, setup] of [
  ['fixed', fresh],
  ['internal', current],
]) {
  test('JSON CLI round trip into a fresh recovery database and independent media: ' + name, () =>
    setup(async ({ root, src, config, target, reference }) => {
      const opts = target()
      async function cli(op, db, ...flags) {
        const { stdout } = await promisify(execFile)(
          process.execPath,
          ['--import', 'tsx', 'scripts/backup/cli.mjs', op, ...flags, '--json'],
          {
            env: {
              ...process.env,
              PGDATABASE: db.database.database,
              NDV_MEDIA_ROOT: db.media,
              NDV_BACKUP_ROOT: root,
              NDV_RESTORE_ROOT: opts.media,
              NDV_RESTORE_PASSWORD: opts.password,
            },
          },
        )
        for (const sensitive of [root, db.media, opts.password, config.database.password])
          assert.ok(!stdout.includes(sensitive))
        const { result, code } = JSON.parse(stdout)
        assert.equal(code, 'ok')
        return result
      }
      const { id } = await cli('create', src)
      assert.equal((await cli('list', src))[0].id, id)
      assert.equal((await cli('verify', src, '--id', id)).objects, reference.objects.length)
      await cli('drill', config, '--id', id)
      assert.ok((await cli('diagnostics', src)).lastDrill)
      assert.equal((await cli('prune', src, '--dry-run')).confirmedCopy, id)
      const { database } = await cli('restore', config, '--id', id)
      assert.match(database, /^recovery_[0-9a-f]{20}$/)
      const pool = adminPool(config)
      try {
        assert.equal(
          (await cli('check', { media: opts.media, database: { database } }, '--id', id)).objects,
          reference.objects.length,
        )
      } finally {
        try {
          await pool.query('drop database ' + database)
          await pool.query('drop role ' + database + '_runtime')
          await rm(opts.media, { recursive: true })
        } finally {
          await pool.end()
        }
      }
    }),
  )
}
function assertGallery(restored, entries) {
  const editions = entries.map(({ release }) => {
    const r = restored.releases.find((entry) => entry.id === release.id)
    return {
      release: r,
      works: r.members.map((id) => restored.works.find((w) => w.id === id)),
    }
  })
  assert.deepEqual(editions, entries)
  const steel = editions.find((e) => e.release.id === 'steel-flame-and-sunlight')
  assert.equal(steel.release.title, 'Steel, Flame and Sunlight')
  assert.deepEqual(
    steel.works.map((w) => w.slug),
    ['the-crystal-blade', 'a-ruby-in-the-flame', 'under-the-green-canopy', 'crown-of-the-sun'],
  )
  const gallery = publicCatalog(editions)
  const visible = entries.filter((e) => e.release.id !== 'winter-watch')
  assert.deepEqual(
    gallery.releases,
    visible.map((e) => e.release),
  )
  assert.deepEqual(
    gallery.works,
    visible.flatMap((e) => e.works),
  )
  const retired = new Set(baseline.works.map((w) => w.id))
  assert.ok(gallery.works.every((w) => !retired.has(w.id)))
  assert.deepEqual(
    gallery.home.collections,
    visible
      .slice(-2)
      .reverse()
      .map((e) => e.release.id),
  )
}
test('internal catalog survives independently of the static gallery and retired IDs', () =>
  lab(async ({ root, config, target }) => {
    const reference = await expected(live)
    const key = await fixture(async (ctx) => {
      assert.ok((await ctx.sync({ apply: true })).ready)
      const { m } = await capture(source(ctx), root)
      assertArchive(m, reference)
      return m.id
    }, live)
    await recover(
      config,
      root,
      key,
      target(async (ctx) => {
        const restored = await assertRestored(ctx, reference)
        for (const kind of ['works', 'releases']) {
          for (const item of baseline[kind]) {
            const original = restored[kind].find((entry) => entry.id === item.id)
            assert.equal(original.slug, item.slug)
            if (kind === 'releases') assert.equal(original.number, item.number)
          }
        }
        assertGallery(restored, history)
      }),
    )
  }))
test('sparse IDs with shared WebP aliases keep all variants and the allocator', () =>
  lab(({ root, config, target }) =>
    portableFixture('C', async (ctx, dir, data) => {
      const reference = await expected(data, dir)
      assert.equal(reference.objects.length, 1)
      assert.ok(nextId(data) > data.works.length)
      assert.ok((await ctx.sync({ apply: true })).ready)
      const { m } = await capture(source(ctx), root)
      assertArchive(m, reference)
      await recover(
        config,
        root,
        m.id,
        target((r) => assertRestored(r, reference)),
      )
    }),
  ))
async function prepare(send, query, serial, base) {
  const draft = await produce(query, 'one', serial)
  const { entry } = draft.input
  assert.equal(entry.works[0].id, nextId(base))
  assert.equal(entry.release.number, Math.max(...base.releases.map((r) => r.number)) + 1)
  assert.ok(!base.releases.some((r) => r.id === entry.release.id))
  const { id } = await send('prepare', draft.input)
  await stage(send, draft)
  const { reviewId } = await send(id + '/inspect')
  const confirm = { confirm: 'APPROVE-TEST-' + reviewId }
  await send(id + '/approve', confirm)
  return { id, confirm, entry, objects: draft.objects, work: entry.works[0].id }
}
async function browserCheck(viewer, reference, job) {
  const { chromium, expect } = fromApp('@playwright/test')
  const browser = await chromium.launch()
  try {
    const p = await browser.newPage({ reducedMotion: 'reduce' })
    p.setDefaultTimeout(15000)
    await p.goto(origin + '/#/wallpapers')
    await expect(p.locator('.viewer')).toHaveAttribute('title', /Guest/)
    await p.locator('.viewer').click()
    const form = p.locator('.account form')
    await form.getByLabel('Username').fill(viewer.username)
    await form.locator('input').nth(1).fill(viewer.password)
    await form.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(p.locator('.viewer')).toHaveAttribute('title', /Synced/, { timeout: 15000 })
    await p.reload()
    await expect(p.locator('.viewer')).toHaveAttribute('title', /Synced/, { timeout: 15000 })
    const snapshot = await p.evaluate(async () =>
      Promise.all(
        ['/api/v1/catalog', '/api/v1/me/library'].map(async (url) => (await fetch(url)).json()),
      ),
    )
    assert.deepEqual(snapshot[1], viewer.library)
    assert.deepEqual(snapshot[0].catalog, reference.visible)
    const { works, releases } = snapshot[0].catalog
    for (const [id, title] of [
      [0, 'Moonveil'],
      [10001, 'Holly Archer'],
      [job.work, 'Blue Finch'],
    ])
      assert.equal(works.find((w) => w.id === id).title, title)
    assert.equal(releases.find((r) => r.id === 'winter-watch').number, 5)
    await p.goto(origin + '/#/wallpapers?art=holly-archer')
    await p.locator('.editor [data-act=jpg]:enabled').waitFor()
    for (const [button, jpg] of [
      [p.locator('.editor [data-act=jpg]'), true],
      [p.getByText('Original WebP'), false],
    ]) {
      const done = p.waitForEvent('download')
      await button.click()
      const data = await readFile(await (await done).path())
      assert.ok(jpg ? data.readUInt16BE(0) === 65496 : data.toString('ascii', 8, 12) === 'WEBP')
    }
  } finally {
    await browser.close()
  }
}
test('recover after complete source loss, racing publication, cleanup, rollback, users, receipts and Vue downloads', () =>
  lab(async ({ root, config, target }) => {
    const viewers = []
    const [moon, undone, pendingWork] = baseline.works
    const winter = baseline.releases.find((r) => r.id === 'winter-watch')
    const holly = baseline.works.find((w) => w.slug === 'holly-archer')
    let job, result, sourcePath, published, withdrawnKey, withdrawn
    const key = await fixture(
      async (ctx) => {
        sourcePath = ctx.media
        assert.ok((await ctx.sync({ apply: true })).ready)
        return serveStack(
          ctx,
          async ({ key, sweep }) => {
            const send = client(key)
            job = await prepare(send, ctx.query, 0, live)
            published = await expected(live, undefined, [job])
            const src = source(ctx)
            const prior = await capture(src, root, {
              snapshot: async () => {
                result = await send(job.id + '/commit', job.confirm)
                await assert.rejects(ctx.sync({ apply: true }), /sandbox_managed/)
              },
            })
            assert.equal(prior.m.tables.works.rows, live.works.length)
            assert.equal(prior.m.tables.releases.rows, live.releases.length)
            await verify(root, prior.m.id, tables)
            await identity({ ...ctx.runtime, media: ctx.media }, async (http) => {
              for (const username of ['dawn', 'dusk']) {
                const password = randomUUID()
                const a = await account(http, username, undefined, password)
                const mutation = op('0', {
                  type: 'save',
                  ids: username === 'dawn' ? [job.work, moon.id, holly.id] : [moon.id, holly.id],
                })
                const receipt = await a.execute(mutation)
                await a.apply({ type: 'bookmark', releaseId: winter.id })
                await a.apply({ type: 'createFolder', name: 'Garden', ids: [holly.id, moon.id] })
                await a.undo(await a.apply({ type: 'unsave', ids: [moon.id] }))
                await a.undo(await a.apply({ type: 'save', ids: [undone.id] }))
                const pending = await a.apply({ type: 'save', ids: [pendingWork.id] })
                viewers.push({
                  username,
                  password,
                  old: a.cookie,
                  library: await a.read(),
                  mutation,
                  receipt,
                  pending,
                })
              }
            })
            let clean
            const final = await capture(src, root, {
              snapshot: async (c) => {
                const lock = await ctx.query('select pg_try_advisory_lock(25003) as ok')
                assert.equal(lock.rows[0].ok, false)
                await ctx.query('update libraries set revision=revision+1')
                await send(job.id + '/rollback', {
                  confirm: job.confirm.confirm.replace('APPROVE', 'WITHDRAW'),
                })
                clean = sweep({ grace: 0 })
                assert.equal(
                  (await c.query('select count(*) from works')).rows[0].count,
                  String(published.internal.works.length),
                )
              },
            })
            await clean
            assertArchive(final.m, published)
            assert.equal(final.m.revision, result.revision)
            return final.m.id
          },
          enable,
        )
      },
      live,
      undefined,
      'C',
    )
    assert.ok(!(await exists(sourcePath)))
    await recover(config, root, key, {
      ...target(async (ctx) => {
        assert.equal(ctx.result.compatibility, 'locale_difference_validated')
        await assertRestored(ctx, published)
        await identity({ ...ctx.runtime, media: ctx.media }, async (http) => {
          for (const v of viewers) {
            await http.expect(401, 'me', undefined, v.old)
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
            assert.deepEqual(await read(), v.library)
            const undo = op(v.library.revision, { type: 'undo', target: v.pending.operationId })
            await http.expect(200, post, undo, cookie)
            v.library = await read()
            assert.ok(!v.library.saved.includes(pendingWork.id))
          }
        })
        await serveStack(
          ctx,
          async ({ key }) => {
            const send = client(key)
            assert.deepEqual(await send(job.id + '/commit', job.confirm), result)
            await browserCheck(viewers[0], published, job)
            const next = await prepare(send, ctx.query, 1, published.internal)
            const publication = await send(next.id + '/commit', next.confirm)
            assert.ok(BigInt(publication.revision) > BigInt(result.revision))
            const both = await expected(live, undefined, [job, next])
            const second = await capture(source(ctx), root)
            assertArchive(second.m, both)
            await recover(
              config,
              root,
              second.m.id,
              target(async (r) => {
                const restored = await assertRestored(r, both)
                assertGallery(restored, [...history, job.entry, next.entry])
              }),
            )
            const rollback = await send(job.id + '/rollback', {
              confirm: job.confirm.confirm.replace('APPROVE', 'WITHDRAW'),
            })
            assert.equal(rollback.state, 'Withdrawn')
            withdrawn = await expected(live, undefined, [job, next], [job])
            const after = await capture(source(ctx), root)
            assert.equal(after.m.revision, rollback.revision)
            assertArchive(after.m, withdrawn)
            withdrawnKey = after.m.id
          },
          (c) => sandbox(c, 'synthetic-only', true),
        )
      }),
      locale: 'en-US',
    })
    await recover(
      config,
      root,
      withdrawnKey,
      target(async (ctx) => {
        await assertRestored(ctx, withdrawn)
        await serveStack(
          ctx,
          async ({ key }) => {
            const send = client(key)
            const third = await prepare(send, ctx.query, 2, withdrawn.internal)
            assert.ok(third.work > job.work)
            assert.equal((await send(third.id + '/commit', third.confirm)).state, 'Published')
          },
          (c) => sandbox(c, 'synthetic-only', true),
        )
      }),
    )
  }))
