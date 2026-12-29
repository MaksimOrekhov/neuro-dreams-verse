import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { cp, readFile, writeFile, unlink } from 'node:fs/promises'
import { identity } from '../../test/identity-http.mjs'
import { account } from '../../test/library-http.mjs'
import { syncMedia } from '../catalog/media.mts'
import { fingerprint, relations, readSnapshot } from '../catalog/snapshot.mts'
import { hash } from '../catalog/source.mts'
import { importCatalog } from '../catalog/import.mts'
import { portableFixture, ids } from './portable-fixture.mjs'
import { capture, plan, dump, tables, local } from './snapshot.mjs'
import { recover } from './restore.mjs'
import { digest, verify, list } from './vault.mjs'
import { prune } from './operations.mjs'
import { lab, source } from './lab.mjs'

async function seal(dir, m) {
  const raw = JSON.stringify(m)
  await writeFile(join(dir, 'manifest.json'), raw)
  await writeFile(join(dir, 'COMPLETE'), digest(raw))
}
async function mutate(dir, m, table, replace) {
  const path = join(dir, table + '.copy')
  const old = await readFile(path, 'utf8')
  const value = replace(old)
  assert.notEqual(value, old)
  await writeFile(path, value)
  Object.assign(m.tables[table], { sha256: digest(value), bytes: Buffer.byteLength(value) })
  await seal(dir, m)
}
for (const [from, to] of [
  ['C', 'C'],
  ['C', 'en-US'],
  ['en-US', 'C'],
  ['en-US', 'sv-SE'],
]) {
  test('portable COPY and catalog ' + from + ' to ' + to, () =>
    lab(({ root, config, target }) =>
      portableFixture(from, async (ctx, dir, data) => {
        assert.ok((await ctx.sync({ apply: true })).ready)
        await identity({ ...ctx.runtime, media: ctx.media }, async (h) => {
          const user = await account(h, 'tester')
          for (const releaseId of ids) await user.apply({ type: 'bookmark', releaseId })
          for (const name of ['Луна Ω 🌊', 'Garden', 'Forest'])
            await user.apply({ type: 'createFolder', name, ids: [] })
          await user.undo(await user.apply({ type: 'save', ids: [0] }))
        })
        await ctx.query(
          "insert into desktop_identities(kind,public_id,slug) values ('releases','a-b','a-b'),('releases','aa','aa')",
        )
        const { m } = await capture(source(ctx), root)
        assert.equal(m.fingerprint, 2)
        await ctx.query("set timezone='Pacific/Auckland'")
        assert.equal((await fingerprint(ctx.query)).state, m.portableState)
        const run = (key, drill = async () => {}) =>
          recover(config, root, key, { ...target(drill), locale: to })
        const first = await run(m.id, async (r) => {
          const c = await r.pool.connect()
          try {
            assert.deepEqual(await readSnapshot(c), data)
            assert.equal((await importCatalog(c, data, { root: dir })).result, 'unchanged')
            assert.ok((await syncMedia(c.query.bind(c), r.store, { apply: true, root: dir })).ready)
          } finally {
            c.release()
          }
          const again = await capture(source(r), root)
          for (const [table, h] of Object.entries(m.tables))
            if (!['media_binding', 'catalog_publication'].includes(table))
              assert.deepEqual(again.m.tables[table], h, table)
          await run(again.m.id)
        })
        assert.equal(first.compatibility, from === to ? 'exact' : 'locale_difference_validated')
        if (from === 'C' && to === 'en-US') {
          const path = join(root, m.id)
          await mutate(path, m, 'library_folders', (s) => s.replace('Forest', 'GARDEN'))
          await assert.rejects(run(m.id), /folder_collision/)
        }
      }),
    ),
  )
}
// Reproduce the original aggregate independently, including its locale-dependent order.
async function legacyReceipt(ctx) {
  const q = ctx.query
  await q('begin')
  await q(local)
  await q('update catalog_revisions set active=false')
  await q('insert into catalog_revisions(latest_count,active) values(4,true)')
  const values = {}
  for (const [table, order] of Object.entries(relations)) {
    // The original receipt predates the optional release themes column.
    const row = table === 'releases' ? "(to_jsonb(t) - 'themes')" : 'to_jsonb(t)'
    values[table] = (
      await q(
        `select encode(sha256(convert_to(string_agg(encode(sha256(convert_to(${row}::text,'UTF8')),'hex'),'' order by ${order}),'UTF8')),'hex') as h from ${table} t`,
      )
    ).rows[0].h
  }
  const state = hash(values)
  assert.notEqual((await fingerprint(q)).state, state)
  await q(
    'insert into catalog_imports select 2,source_version,digest,$1,work_order,release_order,result,changes,media_status from catalog_imports where revision_id=1',
    [state],
  )
  await q('commit')
  return state
}
test('legacy immutable receipt and mixed generation retention', () =>
  lab(({ root, config, target }) =>
    portableFixture('en-US', async (ctx, dir, data) => {
      const state = await legacyReceipt(ctx)
      assert.ok((await ctx.sync({ apply: true })).ready)
      const { m } = await capture(source(ctx), root)
      assert.equal(m.fingerprint, 1)
      const old = { ...m, version: 1, id: m.id.replace('v2-', 'v1-'), tables: {} }
      for (const key of [
        'serialization',
        'fingerprint',
        'legacyOrder',
        'portableState',
        'environment',
      ])
        delete old[key]
      const path = join(root, old.id)
      await cp(join(root, m.id), path, { recursive: true })
      await ctx.query('begin')
      await ctx.query(local)
      for (const t of await plan(ctx.client)) {
        const file = join(path, t.name + '.copy')
        await unlink(file)
        old.tables[t.name] = await dump(ctx.client, t, file, 1)
      }
      await ctx.query('commit')
      await seal(path, old)
      await verify(root, old.id, tables)
      const run = (key, locale, drill = async () => {}) =>
        recover(config, root, key, { ...target(drill), locale })
      await run(old.id, 'en-US')
      await assert.rejects(run(old.id, 'C'), /legacy_locale/)
      await writeFile(join(path, 'DRILLED'), new Date().toISOString())
      await capture(source(ctx), root)
      assert.equal((await list(root)).length, 3)
      const dry = await prune(root, 1)
      assert.equal(dry.confirmedCopy, old.id)
      assert.ok(!dry.candidates.includes(old.id))
      await run(m.id, 'C', async (r) => {
        const c = await r.pool.connect()
        try {
          assert.deepEqual(await readSnapshot(c), data)
          assert.equal((await importCatalog(c, data, { root: dir })).result, 'unchanged')
          assert.ok((await syncMedia(c.query.bind(c), r.store, { apply: true, root: dir })).ready)
        } finally {
          c.release()
        }
        const next = await capture(source(r), root)
        assert.deepEqual(next.m.tables.catalog_imports, m.tables.catalog_imports)
        await run(next.m.id, 'sv-SE')
      })
      await mutate(join(root, m.id), m, 'catalog_imports', (s) => s.replace(state, '0'.repeat(64)))
      await assert.rejects(run(m.id, 'C'), /catalog/)
    }),
  ))
