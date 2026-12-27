import { randomBytes } from 'node:crypto'
import { createOrigin } from '../migration/origin.mjs'
import { join, dirname } from 'node:path'
import { readFile, rm } from 'node:fs/promises'
import { LocalStorage } from '../../src/media/local.ts'
import { migrate, runtimeRole } from '../../src/db/migrate.ts'
import { assertReady } from '../../src/bootstrap.ts'
import {
  environment,
  checkFolderLabels,
  adminPool,
  tables,
  plan,
  restoreTable,
  local,
  copyObjects,
  inspect,
  dump,
} from './snapshot.mjs'
import {
  Failure,
  verify,
  exists,
  free,
  distinct,
  privateRoot,
  write,
  requireSafe,
  markDrill,
  size,
} from './vault.mjs'

import { fixtureLocale } from '../../test/fixture-locale.mjs'
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
async function validate(c, m, media) {
  const store = new LocalStorage(media)
  const storage = await store.identity()
  await assertReady(c, media)
  const refs = await inspect(c, storage, !!m.tables.rehearsal, m.created, m)
  requireSafe(refs.revision === m.revision && same(refs.objects, m.objects), 'references')
  for (const obj of refs.objects) await store.verify(obj)
  requireSafe(!(await c.query('select 1 from sessions limit 1')).rowCount, 'sessions')
  const seq = (await c.query('select last_value,is_called from catalog_revisions_id_seq')).rows[0]
  requireSafe(
    seq.last_value === m.sequence && seq.is_called && BigInt(m.sequence) >= BigInt(m.revision),
    'sequence',
  )
  const layout = await plan(c)
  requireSafe(
    same(
      layout.map((t) => t.name),
      Object.keys(m.tables),
    ),
    'schema',
  )
  for (const t of layout) {
    // Only storage UUIDs may change on a clone. Verify their actual binding first.
    if (t.cols.split(',').includes('storage_id')) {
      requireSafe(
        !(await c.query('select from ' + t.name + ' where storage_id<>$1 limit 1', [storage]))
          .rowCount,
        'storage',
      )
      t.cols = t.cols.replace('storage_id', "'" + m.storage + "'::uuid as storage_id")
    }
    const h = await dump(c, t, undefined, m.version)
    const expected = m.tables[t.name]
    requireSafe(
      h.sha256 === expected.sha256 && h.rows === expected.rows && h.bytes === expected.bytes,
      m.version === 1 ? 'legacy_locale_or_rows' : 'row_mismatch',
    )
  }
}
export async function check(config, root, key) {
  const m = await verify(root, key, tables)
  requireSafe(/^recovery_[0-9a-f]{20}$/.test(config.database.database), 'target')
  const pool = adminPool(config)
  let c
  try {
    c = await pool.connect()
    await c.query('begin isolation level repeatable read read only')
    await c.query(local)
    await validate(c, m, config.media)
    await c.query('commit')
    return { revision: m.revision, objects: m.objects.length }
  } finally {
    c?.release(true)
    await pool.end()
  }
}

// No caller-supplied SQL identifiers or destination database. A drill has a
// separate lifetime and can drop only its own freshly created fixture.
export async function recover(config, root, key, opts = {}) {
  const { media, password, drill, retain = false, hook } = opts
  const db = config.database
  requireSafe(
    ['127.0.0.1', 'localhost', 'db'].includes(db.host) &&
      ['ndv_test', 'postgres'].includes(db.database) &&
      (!drill || db.database === 'ndv_test'),
    'target',
  )
  requireSafe(password?.length >= 16 && password !== db.password, 'credential')
  requireSafe(media && !(await exists(media)), 'target')
  distinct(root, media)
  distinct(config.media, media)
  const m = await verify(root, key, tables)
  const name = (drill ? 'fixture_' : 'recovery_') + randomBytes(10).toString('hex')
  const role = runtimeRole(name)
  const maintenance = adminPool(config)
  const target = { ...config, media, database: { ...db, database: name } }
  const runtime = { ...target, database: { ...target.database, user: role, password } }
  const pool = adminPool(target)
  let made = false,
    owned = false,
    c
  try {
    const server = (
      await maintenance.query(
        "select current_setting('server_version_num')::int as v,current_setting('data_directory') as dir",
      )
    ).rows[0]
    requireSafe(Math.trunc(server.v / 10000) === 17, 'postgres_version')
    if (m.version === 2)
      requireSafe(
        m.environment.databaseEncoding === 'UTF8' && m.environment.serverEncoding === 'UTF8',
        'encoding',
      )
    await environment(maintenance, 'template0')
    const available = opts.free ?? free
    const reserve = 32 * 1024 ** 2 + size(m) * 2 + m.databaseBytes * 2
    requireSafe(
      (await available(dirname(media))) > reserve &&
        (await available(opts.dbVolume ?? server.dir)) > reserve,
      'space',
    )
    requireSafe(
      !(await maintenance.query('select from pg_roles where rolname=$1', [role])).rowCount,
      'role',
    )
    const locale = drill && opts.locale ? fixtureLocale(opts.locale) : ''
    await maintenance.query(
      'create database ' + name + ' template template0 connection limit 0' + locale,
    )
    made = true
    await maintenance.query('revoke connect on database ' + name + ' from public')
    c = await pool.connect()
    const destination = await environment(c)
    const compatibility =
      m.version === 1
        ? 'legacy_unrecorded'
        : same(m.environment, destination)
          ? 'exact'
          : 'locale_difference_validated'
    if (m.tables.library_folders.rows) await checkFolderLabels(c, join(root, key))
    await privateRoot(media, true)
    owned = true
    const store = new LocalStorage(media)
    if (retain) await write(join(media, '.ndv-media'), 'ndv:1:' + m.storage + '\n')
    const storage = await store.initialize()
    await copyObjects(new LocalStorage(join(root, key, 'media')), store, m.objects)
    const q = c.query.bind(c)
    await migrate(c, media, password)
    await q('begin')
    await q(local)
    await q(
      'set local log_parameter_max_length_on_error=0;set local log_min_error_statement=panic;set local log_error_verbosity=terse',
    )
    if (m.tables.catalog_origin) await q(createOrigin)
    if (m.tables.rehearsal)
      await q(await readFile(new URL('../publication/sandbox.sql', import.meta.url), 'utf8'))
    const layout = await plan(c)
    await q(
      'delete from work_allocator;delete from ndv_bootstrap;delete from ndv_migrations;alter table works disable trigger reserve_work;alter table releases disable trigger reserve_release',
    )
    for (const t of layout) {
      await restoreTable(c, t, join(root, key))
      if (t.name === 'works') await hook?.(c)
    }
    await q(
      'set constraints all immediate;alter table works enable trigger reserve_work;alter table releases enable trigger reserve_release',
    )
    await q("select setval('catalog_revisions_id_seq',$1,true)", [m.sequence])
    if (!retain) {
      await q(
        'alter table media_binding disable trigger invalidate_publication;alter table catalog_publication disable trigger immutable_publication',
      )
      for (const table of [
        'media_binding',
        'catalog_publication',
        ...(m.tables.rehearsal ? ['rehearsal'] : []),
      ]) {
        const r = await q('update ' + table + ' set storage_id=$1 where storage_id=$2', [
          storage,
          m.storage,
        ])
        requireSafe(r.rowCount === m.tables[table].rows, 'binding')
      }
      await q(
        'alter table media_binding enable trigger invalidate_publication;alter table catalog_publication enable trigger immutable_publication',
      )
    }
    if (m.legacyOrder) {
      // Preserve the original immutable receipt. The witness only orders rows.
      await q(
        'create schema ndv_recovery; revoke all on schema ndv_recovery from public; create table ndv_recovery.legacy_order(receipt text primary key,proof jsonb not null)',
      )
      await q(
        'insert into ndv_recovery.legacy_order select state_hash,$1 from catalog_imports where revision_id=$2',
        [m.legacyOrder, m.revision],
      )
    }
    const before = performance.now()
    await validate(c, m, media)
    const verificationMs = performance.now() - before
    await q('commit')
    await maintenance.query('alter database ' + name + ' connection limit -1')
    const result = {
      database: name,
      compatibility,
      destination,
      revision: m.revision,
      objects: m.objects.length,
      verificationMs,
    }
    c.release()
    c = undefined
    if (drill) {
      await drill({ pool, runtime, store, media, query: pool.query.bind(pool), result })
      await markDrill(root, key)
    }
    return result
  } catch (error) {
    if (error.code === '23505')
      throw new Failure(
        error.constraint === 'folder_label' ? 'folder_collision' : 'unique_conflict',
      )
    if (error.code === '23514') throw new Failure('constraint_conflict')
    throw error
  } finally {
    c?.release(true)
    await pool.end()
    try {
      if (drill && made) {
        await maintenance.query('drop database ' + name)
        await maintenance.query('drop role if exists ' + role)
      }
      if (drill && owned) await rm(media, { recursive: true, force: true, maxRetries: 3 })
    } finally {
      await maintenance.end()
    }
  }
}
