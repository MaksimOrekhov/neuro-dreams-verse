import { buildCatalog } from '../../../app/src/catalog.ts'
import { latestQuery, themeQuery, editionOrder } from '../../scripts/catalog-reads.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '../../src/db/schema.ts'
import { database, assertReady } from '../../src/bootstrap.ts'
import { createApplication } from '../../src/application.ts'
import { live } from '../../../app/src/content/live.ts'
import { disposable } from '../disposable.mjs'

const run = (name, fn) => test(name, () => disposable(fn))
const reject = (pool, sql, code) => assert.rejects(pool.query(sql), { code })

run(
  'fresh PostgreSQL 17, concurrent migration, repeat, runtime grants and incompatible API schema',
  async ({ pool, upgrade, runtime }) => {
    const {
      rows: [row],
    } = await pool.query('show server_version_num')
    assert.equal(Math.floor(row.server_version_num / 10000), 17)
    await Promise.all([upgrade(), upgrade(), upgrade()])
    await upgrade()
    assert.equal((await pool.query('select * from ndv_migrations')).rowCount, 11)
    const api = database(runtime)
    try {
      await assertReady(api, runtime.media)
      for (const sql of [
        'create schema hidden',
        'create table forbidden(id int)',
        'create temp table forbidden(id int)',
        'alter table works add forbidden text',
        'delete from ndv_migrations',
        'drop table themes cascade',
        "insert into themes values ('Bad')",
      ])
        await reject(api, sql, '42501')
    } finally {
      await api.end()
    }
    const app = await createApplication(runtime, () => {})
    try {
      await app.listen(0, '127.0.0.1')
      const url = (await app.getUrl()) + '/health/ready'
      assert.equal((await fetch(url)).status, 200)
      await pool.query("insert into ndv_migrations(version,hash) values(999,'future')")
      assert.equal((await fetch(url)).status, 503)
      await assert.rejects(upgrade(), /Incompatible/)
    } finally {
      await app.close()
    }
  },
)

run(
  'NDV-026 bootstrap survives an interrupted upgrade and clean retry',
  async ({ pool, upgrade, runtime }) => {
    await pool.query(`create table ndv_bootstrap(singleton boolean primary key default true check(singleton),version integer not null, initialized_at timestamptz not null default now());
insert into ndv_bootstrap(version,initialized_at) values(1,'2026-01-01Z')`)
    await assert.rejects(upgrade(runtime.media + '/does-not-exist'), { code: 'ENOENT' })
    assert.equal((await pool.query("select to_regclass('works') as name")).rows[0].name, null)
    await upgrade()
    assert.equal(
      (await pool.query("select version from ndv_bootstrap where initialized_at='2026-01-01Z'"))
        .rows[0].version,
      1,
    )
    await pool.query("update ndv_migrations set hash='tampered' where version=1")
    await assert.rejects(upgrade(), /Incompatible/)
  },
)

run(
  'cancellation during catalog DDL rolls the journal and tables back together',
  async ({ pool, upgrade }) => {
    await pool.query(`create function interrupt_ddl() returns event_trigger language plpgsql as $$
  begin
    if to_regclass('public.works') is not null then
      raise exception 'Fixture cancellation' using errcode='57014';
    end if;
  end $$;
  create event trigger interrupt_catalog on ddl_command_end when tag in ('CREATE TABLE') execute function interrupt_ddl()`)
    await assert.rejects(
      upgrade(),
      (error) => error.code === '57014' || error.cause?.code === '57014',
    )
    await pool.query('drop event trigger interrupt_catalog;drop function interrupt_ddl()')
    const { rows } = await pool.query(
      "select to_regclass('works') as works,to_regclass('ndv_migrations') as journal",
    )
    assert.deepEqual(rows, [{ works: null, journal: null }])
    await upgrade()
    assert.equal((await pool.query('select * from ndv_migrations')).rowCount, 11)
  },
)

const work = (
  id,
  slug,
) => `insert into works(id,slug,title,theme,published_at,alt,tint,hair,light,portrait_x,portrait_y,landscape_x,landscape_y)
values(${id},'${slug}','Test','Myth',current_date,'Alt','#112233','Black','Soft',0,100,33,66) returning id`

run('identity retirement, generated IDs and concurrent claims', async ({ pool, upgrade }) => {
  await upgrade()
  await pool.query("insert into themes values('Myth')")
  await pool.query(work(10001, 'holly-archer'))
  await reject(pool, work(10001, 'other'), '23505')
  await reject(pool, work(8, 'holly-archer'), '23505')
  await reject(pool, "update works set slug='changed'", '23514')
  await pool.query('delete from works')
  await reject(pool, work(10001, 'other'), '23505')
  await reject(pool, work(8, 'holly-archer'), '23505')
  const next = await Promise.all(['one', 'two'].map((slug) => pool.query(work('default', slug))))
  assert.deepEqual(next.map((r) => Number(r.rows[0].id)).sort(), [10002, 10003])
  const claims = await Promise.allSettled([
    pool.query(work('default', 'same')),
    pool.query(work('default', 'same')),
  ])
  assert.equal(claims.filter((c) => c.status === 'fulfilled').length, 1)
  assert.equal(claims.find((c) => c.status === 'rejected').reason.code, '23505')
  await reject(pool, 'update works set portrait_y=101', '23514')
})

run(
  'membership, cover, theme, home, revisions and deletion of shared releases',
  async ({ pool, upgrade }) => {
    await upgrade()
    await pool.query("insert into themes values('Myth'),('Gothic')")
    await pool.query(work(0, 'zero'))
    await pool.query(work(1, 'one'))
    const release = (id, slug, number) =>
      `insert into releases(id,slug,title,theme,published_at,number,description,cover) values('${id}','${slug}','Volume','Myth',current_date,${number},'Story',0)`
    await reject(pool, release('A', 'a', 1), '23503')
    for (const [id, slug, n] of [
      ['A', 'a', 1],
      ['B', 'b', 2],
    ]) {
      await pool.query(
        release(id, slug, n) + `;insert into release_members values('${id}',0,'Myth',0)`,
      )
    }
    await reject(pool, "insert into release_members values('A',0,'Myth',1)", '23505')
    await reject(pool, "insert into release_members values('A',1,'Myth',0)", '23505')
    await reject(pool, "insert into release_members values('A',1,'Gothic',1)", '23503')
    await reject(pool, "update releases set theme='Gothic' where id='A'", '23503')
    await reject(pool, "update releases set cover=1 where id='A'", '23503')
    await reject(pool, "insert into home_featured values(0,1,'A')", '23503')
    await reject(pool, "insert into home_collections values(0,'missing')", '23503')
    await pool.query("insert into home_featured values(0,0,'A')")
    await reject(pool, "delete from releases where id='A'", '23503')
    await pool.query("delete from releases where id='B'")
    await reject(pool, release('B', 'third', 3), '23505')
    await reject(pool, release('third', 'b', 3), '23505')
    assert.equal((await pool.query('select * from works')).rowCount, 2)
    await pool.query('insert into catalog_revisions(active,latest_count) values(true,4)')
    await reject(pool, 'insert into catalog_revisions(active,latest_count) values(true,4)', '23505')
  },
)

run(
  'one file can back legacy role aliases and multiple works without overwriting bytes',
  async ({ pool, upgrade }) => {
    await upgrade()
    await pool.query("insert into themes values('Myth')")
    await pool.query(work(0, 'zero'))
    await pool.query(work(1, 'one'))
    const file = "insert into media_files values('a.webp',repeat('a',64),'image/webp',617,617,50)"
    await reject(pool, file.replace('617', '0'), '23514')
    await reject(pool, file.replace('64', '63'), '23514')
    await pool.query(file)
    await reject(pool, "insert into asset_versions values(0,'thumb',0,'a.webp')", '23514')
    await pool.query(
      "insert into asset_versions values(0,'thumb',1,'a.webp'),(0,'preview',1,'a.webp'),(1,'download',1,'a.webp')",
    )
    await reject(pool, 'delete from media_files', '23503')
    await reject(pool, 'update media_files set bytes=12', '23514')
    await reject(pool, 'update asset_versions set version=2', '23514')
    await pool.query(file.replace('a.webp', 'b.webp').replace("repeat('a'", "repeat('b'"))
    await pool.query("insert into asset_versions values(0,'thumb',2,'b.webp')")
    assert.equal((await pool.query('select count(*)::int as n from media_files')).rows[0].n, 2)
  },
)

run(
  'static compatibility fixture round-trips public fields, ordered arrays and Winter Watch',
  async ({ pool, upgrade }) => {
    await upgrade()
    const db = drizzle(pool)
    await db.transaction(async (tx) => {
      await tx
        .insert(schema.themes)
        .values([...new Set(live.works.map((w) => w.theme))].map((id) => ({ id })))
      for (const { portrait, landscape, tags, palette, variants, ...w } of live.works) {
        const [portraitX, portraitY] = portrait.split(' ').map(parseFloat)
        const [landscapeX, landscapeY] = landscape.split(' ').map(parseFloat)
        await tx.insert(schema.works).values({ ...w, portraitX, portraitY, landscapeX, landscapeY })
        await tx
          .insert(schema.tags)
          .values(tags.map((tag, position) => ({ tag, position, workId: w.id })))
        await tx
          .insert(schema.palette)
          .values(palette.map((tone, position) => ({ tone, position, workId: w.id })))
        for (const [role, file] of Object.entries(variants)) {
          const key = file.url.slice(2)
          const bytes = await readFile('../app/public/' + key)
          assert.equal(bytes.length, file.bytes)
          await tx.insert(schema.files).values({
            key,
            contentType: 'image/webp',
            sha256: createHash('sha256').update(bytes).digest('hex'),
            width: file.width,
            height: file.height,
            bytes: file.bytes,
          })
          await tx
            .insert(schema.variants)
            .values({ workId: w.id, role, version: file.version, key })
        }
      }
      for (const { members, swatches, ...r } of live.releases) {
        await tx.insert(schema.releases).values(r)
        await tx.insert(schema.members).values(
          members.map((workId, position) => ({
            position,
            workId,
            releaseId: r.id,
            theme: r.theme,
          })),
        )
        await tx
          .insert(schema.swatches)
          .values(swatches.map((color, position) => ({ position, color, releaseId: r.id })))
      }
      await tx.insert(schema.featured).values(
        live.home.featured.map(({ release, work }, position) => ({
          position,
          workId: work,
          releaseId: release,
        })),
      )
      await tx
        .insert(schema.collections)
        .values(live.home.collections.map((releaseId, position) => ({ position, releaseId })))
      await tx.insert(schema.revisions).values({ active: true, latestCount: live.home.latestCount })
    })
    const list = async (sql) => (await pool.query(sql)).rows.map((r) => r.value)
    const works =
      await list(`select jsonb_strip_nulls(jsonb_build_object('id',id,'slug',slug,'title',title,'alt',alt,'theme',theme,'publishedAt',published_at,'tint',tint,'hair',hair,'light',light,'characterId',character_id,
'portrait',portrait_x||'% '||portrait_y||'%','landscape',landscape_x||'% '||landscape_y||'%',
'tags',array(select tag from work_tags where work_id=w.id order by position),
'palette',array(select tone from work_palette where work_id=w.id order by position),
'variants',(select jsonb_object_agg(role,jsonb_build_object('url','./'||object_key,'format','webp','width',width,'height',height,'bytes',bytes,'version',version)) from asset_versions join media_files using(object_key) where work_id=w.id))) as value from works w order by id`)
    assert.deepEqual(works, live.works)
    const actual = buildCatalog(live)
    assert.deepEqual(
      (await pool.query(latestQuery, [live.home.latestCount])).rows.map((r) => Number(r.id)),
      actual.latest.map((w) => w.id),
    )
    assert.deepEqual(
      (await pool.query('select id from releases order by ' + editionOrder)).rows.map((r) => r.id),
      actual.releases.map((r) => r.id),
    )
    for (const theme of new Set(works.map((w) => w.theme))) {
      // SQL reads the imported values. Editorial corrections are applied by the site.
      const expected = live.works
        .filter(
          (w) =>
            w.theme === theme ||
            live.releases.some((r) => r.members.includes(w.id) && r.themes?.includes(theme)),
        )
        .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.id - b.id)
      assert.deepEqual(
        (await pool.query(themeQuery, [theme, 3])).rows.map((r) => Number(r.id)),
        expected.slice(0, 3).map((w) => w.id),
      )
    }
    const releases =
      await list(`select jsonb_strip_nulls(jsonb_build_object('id',id,'slug',slug,'theme',theme,'themes',themes,'title',title,'description',description,'publishedAt',published_at,'number',number,'cover',cover,
'members',array(select work_id from release_members where release_id=r.id order by position),
'swatches',array(select color from release_swatches where release_id=r.id order by position))) as value from releases r order by number`)
    assert.deepEqual(releases, live.releases)
    assert.deepEqual(
      await list(
        "select jsonb_build_object('work',work_id,'release',release_id) as value from home_featured order by position",
      ),
      live.home.featured,
    )
    assert.deepEqual(
      await list('select release_id as value from home_collections order by position'),
      live.home.collections,
    )
    assert.deepEqual(
      await list('select latest_count as value from catalog_revisions where active'),
      [live.home.latestCount],
    )
    assert.equal(
      (await pool.query(work('default', 'auto'))).rows[0].id,
      String(live.works.reduce((max, work) => Math.max(max, work.id), 0) + 1),
    )
  },
)
