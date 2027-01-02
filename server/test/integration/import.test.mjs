import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, copyFile, mkdir, rm } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { disposable } from '../disposable.mjs'
import { migrations } from '../../src/db/plan.ts'
import { database } from '../../src/bootstrap.ts'
import { importCatalog } from '../../scripts/catalog/import.mts'
import { readSnapshot, fingerprint } from '../../scripts/catalog/snapshot.mts'
import { publicRoot, verify } from '../../scripts/catalog/source.mts'
import { live } from '../../../app/src/content/live.ts'
import { latestQuery, editionOrder, themeQuery } from '../../scripts/catalog-reads.mjs'
import { baseline, baselineRoot } from '../catalog-v1.mjs'

function fixture(name, fn) {
  test(name, () =>
    disposable(async ({ pool, upgrade, runtime }) => {
      await upgrade()
      const run = async (data = baseline, options = {}) => {
        const client = await pool.connect()
        try {
          return await importCatalog(client, data, {
            apply: true,
            root: data === live ? publicRoot : baselineRoot,
            ...options,
          })
        } finally {
          client.release()
        }
      }
      const read = async () => {
        const client = await pool.connect()
        try {
          return await readSnapshot(client)
        } finally {
          client.release()
        }
      }
      const state = () => fingerprint(pool.query.bind(pool))
      const count = async () =>
        Number((await pool.query('select count(*) from catalog_revisions')).rows[0].count)
      await fn({ pool, run, read, state, count, runtime })
    }),
  )
}

fixture(
  'dry-run is read only, live round-trips and unchanged imports preserve ledger, counters and revision',
  async ({ pool, run, read, state, count, runtime }) => {
    const before = await state()
    const dry = await run(live, { apply: false })
    assert.equal(dry.result, 'planned')
    assert.deepEqual(await state(), before)
    assert.equal(await count(), 0)
    const first = await run(live, { expect: dry.token })
    assert.equal(first.result, 'applied')
    assert.equal(first.digest, dry.digest)
    verify(live, await read())
    const after = await state()
    assert.equal((await run(live)).result, 'unchanged')
    assert.deepEqual(await state(), after)
    assert.equal(await count(), 1)
    assert.equal(
      (await pool.query('select next_id from work_allocator')).rows[0].next_id,
      String(live.works.reduce((max, work) => Math.max(max, work.id), 0) + 1),
    )
    const api = database(runtime)
    try {
      await assert.rejects(api.query('delete from catalog_imports'), { code: '42501' })
      await assert.rejects(api.query('update works set title=title'), { code: '42501' })
    } finally {
      await api.end()
    }
  },
)

fixture(
  'release themes round-trip and reverting to the old scalar preserves its shape',
  async ({ run, read, pool, count }) => {
    const data = structuredClone(baseline)
    const release = data.releases[0]
    assert.equal((await run(data)).result, 'applied')
    assert.deepEqual(await read(), baseline)
    release.themes = [release.theme, 'Sci-Fi', 'Cyberpunk']
    const change = await run(data)
    assert.equal(change.result, 'applied')
    assert.equal(change.releases.updated, 1)
    assert.equal(change.works.updated, 0)
    assert.deepEqual(await read(), data)
    assert.equal((await run(data)).result, 'unchanged')
    assert.equal(
      (await pool.query("select id from themes where id in ('Sci-Fi','Cyberpunk')")).rowCount,
      2,
    )
    assert.deepEqual(
      (await pool.query(themeQuery, ['Sci-Fi', 100])).rows.map((r) => Number(r.id)).sort(),
      [...release.members].sort(),
    )
    release.themes.reverse()
    assert.equal((await run(data)).result, 'blocked')
    release.themes = [release.theme, release.theme]
    assert.equal((await run(data)).result, 'blocked')
    assert.equal(await count(), 2)
    delete release.themes
    assert.equal((await run(data)).result, 'applied')
    assert.deepEqual(await read(), baseline)
  },
)

fixture(
  'compare metadata, child-only changes, home arrays, order and shared work across two editions',
  async ({ pool, run, read, count }) => {
    const d = structuredClone(baseline)
    await run(d)
    d.works[0].title = 'Revised Moonveil'
    assert.equal((await run(d)).works.updated, 1)
    d.works[0].tags.push('test')
    assert.equal((await run(d)).links.tags, 1)
    d.works[0].tags.reverse()
    assert.equal((await run(d)).links.tags, 1)
    d.releases[0].members.reverse()
    assert.equal((await run(d)).links.members, 1)
    d.home.featured.reverse()
    assert.equal((await run(d)).links.featured, true)
    d.releases.push({
      ...d.releases[0],
      id: 'Second',
      slug: 'second',
      number: 6,
      members: [0],
      cover: 0,
    })
    d.works[0].portrait = '0% 100%'
    d.works[0].landscape = '91% 19%'
    d.works[0].palette.reverse()
    d.releases[0].cover = 4
    d.releases[0].swatches.reverse()
    d.home.collections.reverse()
    d.works.reverse()
    d.releases.reverse()
    for (const x of [...d.works, ...d.releases]) x.publishedAt = '2026-01-01'
    assert.equal((await run(d)).result, 'applied')
    verify(d, await read())
    assert.equal((await run(d)).result, 'unchanged')
    assert.equal(await count(), 7)
    assert.deepEqual(
      (await pool.query(latestQuery, [4])).rows.map((r) => Number(r.id)),
      [0, 1, 2, 3],
    )
    assert.deepEqual(
      (await pool.query('select number from releases order by ' + editionOrder)).rows.map(
        (r) => r.number,
      ),
      [1, 2, 3, 4, 5, 6],
    )
  },
)

fixture(
  'version-only and image-only changes append versions, preserve old files and reject URL reuse',
  async ({ pool, run, read, count }) => {
    const root = await mkdtemp('node_modules/import-images-')
    try {
      const d = structuredClone(baseline)
      for (const w of d.works)
        for (const file of Object.values(w.variants)) {
          await mkdir(dirname(join(root, file.url)), { recursive: true })
          await copyFile(join(publicRoot, file.url), join(root, file.url))
        }
      const v = d.works[0].variants
      v.preview = { ...v.download }
      await run(d, { root })
      assert.equal((await pool.query('select * from media_files')).rowCount, 26)
      v.preview = { ...v.thumb, version: 2, url: './new.webp' }
      await copyFile(join(root, v.thumb.url), join(root, v.preview.url))
      assert.equal((await run(d, { root })).links.versions, 1)
      assert.equal((await pool.query('select * from media_files')).rowCount, 26)
      v.preview = { ...baseline.works[0].variants.preview, version: 3 }
      assert.equal((await run(d, { root })).newFiles, 1)
      assert.equal((await pool.query('select * from asset_versions')).rowCount, 29)
      verify(d, await read())
      const previous = structuredClone(d)
      await copyFile(join(root, v.thumb.url), join(root, v.preview.url))
      v.preview = { ...v.thumb, url: v.preview.url, version: 4 }
      assert.equal((await run(d, { root })).canApply, false)
      await rm(join(root, v.preview.url))
      await assert.rejects(run(d, { root }), /Media verification/)
      assert.equal(await count(), 3)
      verify(previous, await read())
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  },
)

fixture(
  'refuse missing entities, changed slug, number, case, ID and stale dry-run token',
  async ({ run, read, count }) => {
    await run()
    for (const edit of [
      (d) => (d.works[0].slug = 'different'),
      (d) => (d.releases.at(-1).number = 42),
      (d) => (d.releases.at(-1).id = 'Winter-Watch'),
      (d) => {
        d.works.at(-1).id = 999
        d.releases.at(-1).members = [999]
        d.releases.at(-1).cover = 999
      },
      (d) => {
        d.works.pop()
        d.releases.pop()
      },
    ]) {
      const d = structuredClone(baseline)
      edit(d)
      assert.equal((await run(d)).result, 'blocked')
    }
    const dry = await run(baseline, { apply: false })
    const d = structuredClone(baseline)
    d.home.latestCount = 2
    await run(d)
    assert.equal((await run(baseline, { expect: dry.token })).result, 'blocked')
    assert.equal(await count(), 2)
    verify(d, await read())
  },
)

fixture(
  'author edits and unseen relational drift block even an identical source',
  async ({ pool, run, count }) => {
    await run()
    await pool.query("update works set title='Local edit' where id=0")
    assert.equal((await run()).canApply, false)
    assert.equal(
      (await pool.query('select title from works where id=0')).rows[0].title,
      'Local edit',
    )
    await pool.query(
      "update works set title='Moonveil' where id=0;update work_tags set position=99 where work_id=0",
    )
    assert.equal((await run()).canApply, false)
    assert.equal(await count(), 1)
  },
)

fixture(
  'unmanaged author database and retired work ID cannot be seeded',
  async ({ pool, run, count }) => {
    await pool.query(`insert into themes values('Myth');
insert into works(id,slug,title,theme,published_at,alt,tint,hair,light,portrait_x,portrait_y,landscape_x,landscape_y)
values(0,'removed','Local','Myth',current_date,'Alt','#123456','Black','Soft',0,100,33,66);delete from works`)
    const report = await run()
    assert.equal(report.canApply, false)
    assert.ok(report.conflicts.includes('Reserved ID or slug'))
    assert.equal(await count(), 0)
  },
)

fixture(
  'concurrent identical imports coalesce and competing edits do not overwrite each other',
  async ({ run, read, count }) => {
    const pair = await Promise.all([run(), run()])
    assert.deepEqual(new Set(pair.map((x) => x.result)), new Set(['applied', 'unchanged']))
    const a = structuredClone(baseline)
    const b = structuredClone(baseline)
    a.works[0].title = 'First'
    b.works[0].title = 'Second'
    const edits = await Promise.all([run(a), run(b)])
    assert.deepEqual(new Set(edits.map((x) => x.result)), new Set(['applied', 'blocked']))
    verify(edits[0].canApply ? a : b, await read())
    assert.equal(await count(), 2)
  },
)

fixture(
  'rollback after parents, during relations and before commit preserves previous snapshot',
  async ({ pool, read, run, count, state }) => {
    await run()
    const before = await state()
    const d = structuredClone(baseline)
    d.releases.push({ ...d.releases[0], id: 'Second', slug: 'second', number: 6 })
    for (const at of ['insert into releases', 'insert into release_members', 'commit']) {
      const c = await pool.connect()
      try {
        const failing = {
          query: async (sql, params) => {
            if (at === 'commit' && sql === at) throw Error('interrupted')
            const result = await c.query(sql, params)
            if (sql.startsWith(at)) throw Error('interrupted')
            return result
          },
        }
        await assert.rejects(
          importCatalog(failing, d, { apply: true, root: baselineRoot }),
          /interrupted/,
        )
      } finally {
        c.release()
      }
      assert.deepEqual(await state(), before)
      assert.equal(await count(), 1)
      verify(baseline, await read())
    }
    assert.equal((await run(d)).result, 'applied')
    verify(d, await read())
  },
)

test('upgrade populated NDV-027 without adopting author rows', () =>
  disposable(async ({ pool, upgrade }) => {
    await pool.query(
      `create table ndv_migrations(version integer primary key,hash text not null,applied_at timestamptz not null default now())`,
    )
    for (const [i, m] of migrations.slice(0, 3).entries()) {
      for (const stmt of m.sql) await pool.query(stmt)
      await pool.query('insert into ndv_migrations(version,hash) values($1,$2)', [i + 1, m.hash])
    }
    await pool.query("insert into themes values('Local')")
    await upgrade()
    await upgrade()
    assert.equal((await pool.query("select * from themes where id='Local'")).rowCount, 1)
    assert.equal((await pool.query('select * from catalog_imports')).rowCount, 0)
  }))
fixture(
  'disconnect the writer before commit and read the old snapshot in another time zone',
  async ({ pool, run, read, count }) => {
    await run()
    const next = structuredClone(baseline)
    next.works[0].title = 'Pending'
    const writer = await pool.connect()
    let disconnected = false
    try {
      const interrupted = {
        query: async (sql, params) => {
          if (sql === 'commit') {
            const reader = await pool.connect()
            try {
              await reader.query("set timezone='Pacific/Honolulu'")
              verify(baseline, await readSnapshot(reader))
            } finally {
              reader.release()
            }
            writer.release(true)
            disconnected = true
            throw Error('Disconnected')
          }
          if (disconnected) throw Error('Disconnected')
          return writer.query(sql, params)
        },
      }
      await assert.rejects(
        importCatalog(interrupted, next, { apply: true, root: baselineRoot }),
        /Disconnected/,
      )
    } finally {
      if (!disconnected) writer.release()
    }
    assert.equal(disconnected, true)
    assert.equal(await count(), 1)
    verify(baseline, await read())
    assert.equal((await run(next)).result, 'applied')
  },
)

fixture(
  'media changed after validation aborts the transaction and keeps the previous receipt',
  async ({ pool, run, read, count }) => {
    await run()
    const d = structuredClone(baseline)
    d.works[0].title = 'Changed'
    const root = await mkdtemp('node_modules/import-race-')
    const c = await pool.connect()
    try {
      for (const w of d.works)
        for (const f of Object.values(w.variants)) {
          await mkdir(dirname(join(root, f.url)), { recursive: true })
          await copyFile(join(publicRoot, f.url), join(root, f.url))
        }
      const racing = {
        query: async (sql, params) => {
          const result = await c.query(sql, params)
          if (sql === 'set constraints all immediate')
            await copyFile(
              join(publicRoot, d.works[1].variants.thumb.url),
              join(root, d.works[0].variants.thumb.url),
            )
          return result
        },
      }
      await assert.rejects(importCatalog(racing, d, { root, apply: true }), /Media changed/)
    } finally {
      c.release()
      await rm(root, { recursive: true, force: true })
    }
    assert.equal(await count(), 1)
    verify(baseline, await read())
  },
)

fixture(
  'Mobile scenery round-trips without hair or a character and can return to legacy data',
  async ({ run, read, pool }) => {
    const data = structuredClone(baseline)
    const scene = data.works.find((w) => !w.characterId)
    delete scene.hair
    scene.content = 'scenery'
    await run(data)
    assert.deepEqual(await read(), data)
    await assert.rejects(
      pool.query("update works set character_id='person' where id=$1", [scene.id]),
      { code: '23514' },
    )
    await run(baseline)
    assert.deepEqual(await read(), baseline)
  },
)
