import { migrations } from '../../src/db/plan.ts'
import { database, assertReady } from '../../src/bootstrap.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { latestQuery, editionOrder, themeQuery } from '../../scripts/catalog-reads.mjs'
import { disposable } from '../disposable.mjs'
import { buildCatalog } from '../../../app/src/catalog.ts'
import { live } from '../../../app/src/content/live.ts'

const run = (name, fn) => test(name, () => disposable(fn))
const work = (
  id = 0,
  slug = 'one',
) => `insert into works(id,slug,title,theme,published_at,alt,tint,hair,light,portrait_x,portrait_y,landscape_x,landscape_y)
values(${id},'${slug}','Original','Myth','2026-01-01','Alt','#123456','Black','Soft',0,100,33,66)`
const edition = (id = 'Winter', slug = 'winter-watch', n = 5) =>
  `insert into releases(id,slug,title,theme,published_at,number,description,cover) values('${id}','${slug}','Winter Watch','Myth','2026-01-01',${n},'Snow',0)`
const member = (id = 'Winter') => `;insert into release_members values('${id}',0,'Myth',0)`
const seed = async (pool) =>
  pool.query("insert into themes values('Myth');" + work() + ';' + edition() + member())
const conflict = (pool, sql) => assert.rejects(pool.query(sql), { code: '23505' })

run('repeat migration removes direct UPDATE', async ({ pool, upgrade, runtime }) => {
  await upgrade()
  const role = runtime.database.user
  await pool.query('grant update on works to ' + role)
  await upgrade()
  assert.equal(
    (await pool.query("select has_table_privilege($1,'works','UPDATE') as allowed", [role])).rows[0]
      .allowed,
    false,
  )
})

run(
  'benchmark latest four match buildCatalog when publication dates tie',
  async ({ pool, upgrade }) => {
    await upgrade()
    const data = structuredClone(live)
    for (const w of data.works)
      w.publishedAt = [0, 1, 2, 3, 10001].includes(w.id) ? '2026-01-01' : '2025-01-01'
    data.home.latestCount = 4
    for (const r of data.releases) r.publishedAt = '2026-01-01'
    await pool.query("insert into themes values('Myth')")
    for (const w of data.works)
      await pool.query(work(w.id, w.slug).replace('2026-01-01', w.publishedAt))
    assert.deepEqual(
      (await pool.query(latestQuery, [4])).rows.map((r) => Number(r.id)),
      buildCatalog(data).latest.map((w) => w.id),
    )
    assert.deepEqual(
      (await pool.query(themeQuery, ['Myth', 4])).rows.map((r) => Number(r.id)),
      [0, 1, 2, 3],
    )
    for (const r of data.releases) await pool.query(edition(r.id, r.slug, r.number) + member(r.id))
    assert.deepEqual(
      (await pool.query('select id from releases order by ' + editionOrder)).rows.map((r) => r.id),
      buildCatalog(data).releases.map((r) => r.id),
    )
  },
)

run('retired edition number cannot be reused', async ({ pool, upgrade }) => {
  await upgrade()
  await seed(pool)
  await pool.query('delete from releases')
  await upgrade()
  await conflict(pool, edition('Other', 'other') + member('Other'))
})
for (const [kind, insert] of [
  ['work', work()],
  ['release', edition()],
])
  run('active ' + kind + ' replay is idempotent', async ({ pool, upgrade }) => {
    await upgrade()
    await seed(pool)
    assert.equal((await pool.query(insert + ' on conflict do nothing')).rowCount, 0)
  })
run(
  'repair table, column, grant option, schema and temporary grants while preserving API reads',
  async ({ pool, upgrade, runtime }) => {
    await upgrade()
    const { user, database: name } = runtime.database
    await pool.query(`grant insert,update,delete,truncate,select on works to ${user} with grant option;
grant update(title),insert(slug) on releases to ${user};
grant create on schema public to ${user};
grant create,temp on database ${name} to ${user}`)
    await upgrade()
    const api = database(runtime)
    try {
      await assertReady(api, runtime.media)
      const { rows } =
        await api.query(`select has_any_column_privilege('releases','UPDATE,INSERT') as cols,
has_table_privilege('works','INSERT,UPDATE,TRUNCATE,DELETE,SELECT WITH GRANT OPTION') as excess,
has_table_privilege('works','SELECT') as allowed`)
      assert.deepEqual(rows, [{ cols: false, excess: false, allowed: true }])
    } finally {
      await api.end()
    }
  },
)

run(
  'reject PUBLIC, sequence, routine, foreign schema, membership and ownership drift',
  async ({ pool, upgrade, runtime }) => {
    await upgrade()
    const { user, database: name } = runtime.database
    for (const grant of [
      'update(title) on works',
      'execute on function immutable_record()',
      'usage on sequence catalog_revisions_id_seq',
      'create on schema public',
      'temporary on database ' + name,
    ]) {
      await pool.query('grant ' + grant + ' to public')
      await assert.rejects(upgrade(), /Unexpected runtime privileges/)
      await pool.query('revoke ' + grant + ' from public')
    }
    for (const grant of [
      'usage on sequence catalog_revisions_id_seq',
      'execute on function immutable_record()',
      'select(public_id) on catalog_identities',
    ]) {
      await pool.query('grant ' + grant + ' to ' + user)
      await assert.rejects(upgrade(), /Unexpected runtime privileges/)
      await pool.query('revoke ' + grant + ' from ' + user)
    }
    await pool.query('create schema extra;grant usage on schema extra to ' + user)
    await assert.rejects(upgrade(), /privileges: schema/)
    await pool.query('revoke usage on schema extra from ' + user)
    await pool.query('grant pg_read_all_settings to ' + user)
    await assert.rejects(upgrade(), /membership/)
    await pool.query('revoke pg_read_all_settings from ' + user)
    await upgrade()
    await pool.query('alter table works owner to ' + user)
    await assert.rejects(upgrade(), /ownership/)
  },
)

run(
  'work and release replays reject identity drift, changed content and tombstones even with conflict handling',
  async ({ pool, upgrade }) => {
    await upgrade()
    await seed(pool)
    for (const sql of [
      work(0, 'changed'),
      work(11),
      work().replace('Original', 'Revision'),
      edition('Winter', 'changed'),
      edition('New'),
      edition('Winter', 'winter-watch', 6),
      edition().replace('Snow', 'Rain'),
    ]) {
      await conflict(pool, sql + ' on conflict do nothing')
    }
    await assert.rejects(pool.query('update releases set number=6'), { code: '23514' })
    await pool.query('delete from releases;delete from works')
    for (const sql of [
      work(),
      work(0, 'changed'),
      work(4),
      edition(),
      edition('Winter', 'other', 7),
      edition('Other', 'winter-watch', 7),
    ])
      await conflict(pool, sql + ' on conflict do nothing')
  },
)

run(
  'concurrent identical and conflicting rows serialize without advancing allocators on retries or rollback',
  async ({ pool, upgrade }) => {
    await upgrade()
    await pool.query("insert into themes values('Myth')")
    const same = async (sql) => {
      const results = await Promise.all([pool.query(sql), pool.query(sql)])
      assert.deepEqual(
        results.map((r) => (Array.isArray(r) ? r[0].rowCount : r.rowCount)).sort(),
        [0, 1],
      )
    }
    await same(work())
    await same(edition() + member() + ' on conflict do nothing')
    await pool.query(
      'begin;' + work(20000, 'rolled') + ';' + edition('Temp', 'temp', 99) + ';rollback',
    )
    assert.equal((await pool.query('select next_id from work_allocator')).rows[0].next_id, '1')
    await same(work(10001, 'holly-archer'))
    assert.equal((await pool.query(work('default', 'auto') + ' returning id')).rows[0].id, '10002')
    for (const pair of [
      [work(12, 'first'), work(12, 'second')],
      [edition('A', 'a', 6) + member('A'), edition('B', 'b', 6) + member('B')],
    ]) {
      const results = await Promise.allSettled(pair.map((sql) => pool.query(sql)))
      assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
      assert.equal(results.find((r) => r.status === 'rejected').reason.code, '23505')
    }
    await pool.query('delete from releases')
    await Promise.all(
      ['C', 'D'].map((id) => pool.query(edition(id, id.toLowerCase(), 'default') + member(id))),
    )
    assert.deepEqual(
      (await pool.query('select number from releases order by number')).rows.map((r) => r.number),
      [7, 8],
    )
  },
)

async function previous(pool) {
  await pool.query(`create table ndv_bootstrap(singleton boolean primary key default true check(singleton), version integer not null, initialized_at timestamptz not null default now());
insert into ndv_bootstrap(version) values(1);
create table ndv_migrations(version integer primary key,hash text not null,applied_at timestamptz not null default now())`)
  for (const [i, m] of migrations.slice(0, 2).entries()) {
    for (const stmt of m.sql) await pool.query(stmt)
    await pool.query('insert into ndv_migrations(version,hash) values($1,$2)', [i + 1, m.hash])
  }
  await seed(pool)
  await pool.query(
    "insert into home_featured values(0,0,'Winter');insert into work_tags(work_id,position,tag) values(0,0,'Snow')",
  )
}

run(
  'upgrade populated PR 52, roll back on interrupted deployment, preserve rows and reserve Winter Watch 5',
  async ({ pool, upgrade, runtime }) => {
    await previous(pool)
    const snapshot = async () =>
      (
        await pool.query(
          'select * from releases join release_members on release_id=id join home_featured using(release_id,work_id) join work_tags using(work_id)',
        )
      ).rows
    const before = await snapshot()
    assert.equal(before.length, 1)
    await assert.rejects(upgrade(runtime.media + '/absent'), { code: 'ENOENT' })
    assert.equal((await pool.query('select * from ndv_migrations')).rowCount, 2)
    assert.deepEqual(await snapshot(), before)
    await Promise.all([upgrade(), upgrade()])
    assert.deepEqual(await snapshot(), [{ ...before[0], themes: null }])
    assert.equal(
      (await pool.query("select release_number from catalog_identities where kind='releases'"))
        .rows[0].release_number,
      5,
    )
    assert.deepEqual(
      (await pool.query('select hash from ndv_migrations order by version')).rows.map(
        (r) => r.hash,
      ),
      migrations.map((m) => m.hash),
    )
  },
)

run(
  'missing pre-upgrade retired numbers block startup until recovered by exact ID and slug',
  async ({ pool, upgrade }) => {
    await previous(pool)
    await pool.query('delete from home_featured;delete from releases')
    const blocked = () =>
      assert.rejects(upgrade(), (e) => e.cause?.message.includes('Missing retired release numbers'))
    await blocked()
    await pool.query(
      "create table ndv_legacy_numbers(id text primary key,slug text unique,number int unique);insert into ndv_legacy_numbers values('Winter','wrong',5)",
    )
    await blocked()
    await pool.query("update ndv_legacy_numbers set slug='winter-watch'")
    await upgrade()
    await conflict(pool, edition('Other', 'other') + member('Other'))
  },
)
run(
  'a failed batch leaves no partial reservation and ledger rows remain immutable',
  async ({ pool, upgrade }) => {
    await upgrade()
    await seed(pool)
    await conflict(pool, work(25, 'new') + ';' + work(26, 'one') + ' on conflict do nothing')
    assert.equal(
      (await pool.query("select * from catalog_identities where public_id='25'")).rowCount,
      0,
    )
    assert.equal((await pool.query('select next_id from work_allocator')).rows[0].next_id, '1')
    for (const sql of [
      "update catalog_identities set release_number=6 where kind='releases'",
      'delete from catalog_identities',
      "update releases set id='Different'",
      'update works set id=99',
    ]) {
      await assert.rejects(pool.query(sql), { code: '23514' })
    }
    const { rows } = await pool.query(
      "select indexdef from pg_indexes where schemaname='public' and indexname in ('works_latest','works_theme_latest','releases_theme')",
    )
    assert.equal(rows.length, 3)
    for (const { indexdef } of rows)
      assert.match(indexdef, /published_at DESC NULLS LAST, (id|number)\)$/)
  },
)
