import { isDeepStrictEqual as same } from 'node:util'
import { assertReady } from '../../src/bootstrap.ts'
import { project } from '../../src/catalog/service.ts'
import { publicSnapshot } from '../catalog/media.mts'
import { fingerprint, order, readManifest, receipt, relations } from '../catalog/snapshot.mts'
import { hash, verify } from '../catalog/source.mts'
import { plan } from '../catalog/plan.mts'
import { write } from '../catalog/write.mts'
import { createOrigin } from './origin.mjs'
import { requireMatch } from './source.mjs'

const settings =
  "set local search_path=public,pg_temp; set local timezone='UTC'; set local lock_timeout='5s'"

export async function begin(q, write = false) {
  await q(write ? 'begin' : 'begin isolation level repeatable read read only')
  await q(settings)
  if (write) {
    await q('select pg_advisory_xact_lock_shared(25001)')
    await q('select pg_advisory_xact_lock(25002)')
    await q(
      'lock table ' +
        Object.keys(relations).join(',') +
        ',catalog_imports,published_media,media_binding,catalog_publication,ndv_bootstrap,ndv_migrations in share row exclusive mode',
    )
  }
}

export async function status(q) {
  const [db] = (
    await q(`select current_database() as database,pg_database.oid::text, initialized_at::text as initialized,
 current_setting('server_version_num')::int as version,
 to_regclass('public.rehearsal') is not null as sandbox,
 to_regclass('public.catalog_origin') is not null as migrated from pg_database cross join ndv_bootstrap where datname=current_database()`)
  ).rows
  const [binding] = (await q('select storage_id,revision_id from media_binding')).rows
  const [publication] = (
    await q('select storage_id,revision_id,generation from catalog_publication')
  ).rows
  const [origin] = db.migrated
    ? (await q('select plan_digest,revision_id,archive from catalog_origin')).rows
    : []
  const active = await receipt(q)
  return { db, binding: binding ?? null, publication: publication ?? null, origin, active }
}

// Compare the relational round trip, identity ledger, immutable receipt,
// media authorization and the API response independently of the write plan.
async function reconcile(q, s, id, info) {
  const { active, origin, binding, publication } = info
  requireMatch(
    origin && origin.revision_id === active?.revision && same(origin.archive, s.archive),
    'origin_mismatch',
  )
  requireMatch(binding?.storage_id === id && publication?.storage_id === id, 'storage_mismatch')
  requireMatch(
    binding.revision_id === active.revision && publication.revision_id === active.revision,
    'revision_mismatch',
  )
  requireMatch(
    active.digest === s.digest && active.source_version === s.data.version,
    'digest_mismatch',
  )
  verify(s.data, await readManifest(q, active))
  const ledger = (await q('select kind,public_id,slug,release_number from catalog_identities')).rows
  const map = (rows) => new Map(rows.map((r) => [r.kind + ':' + r.public_id, r]))
  requireMatch(
    same(map(ledger), map(s.identities)) &&
      (await q('select next_id from work_allocator')).rows[0].next_id === s.nextId,
    'ledger_mismatch',
  )
  const files = (
    await q(`select p.work_id,p.role,p.version,f.sha256,p.revision_id
 from published_media p join asset_versions using(work_id,role,version) join media_files f using(object_key)`)
  ).rows
  const expected = new Map(s.rows.map((r) => [r.work_id + ':' + r.role, r]))
  const data = structuredClone(s.data)
  for (const w of data.works)
    for (const [role, file] of Object.entries(w.variants))
      w.variants[role] = { ...file, url: expected.get(w.id + ':' + role).url }
  for (const file of files) {
    const key = file.work_id + ':' + file.role
    const ref = expected.get(key)
    requireMatch(
      ref &&
        file.sha256 === ref.sha256 &&
        file.version === ref.version &&
        file.revision_id === active.revision,
      'media_reference',
    )
    expected.delete(key)
  }
  requireMatch(!expected.size, 'missing_reference')
  const row = (await q('select manifest,revision_id as revision from catalog_publication')).rows[0]
  const { full } = project(row)
  requireMatch(same(full.catalog, data) && full.revision === active.revision, 'projection_mismatch')
  return hash(full)
}

export async function inspectDatabase(client, s, media, id) {
  const q = client.query.bind(client)
  await assertReady(client, media)
  const info = await status(q)
  const { db, binding, publication, active, origin } = info
  requireMatch(Math.trunc(db.version / 10000) === 17, 'postgres_version')
  requireMatch(!db.sandbox, 'sandbox_managed')
  if (binding) requireMatch(binding.storage_id === id, 'storage_mismatch')
  const fp = await fingerprint(q, active?.state_hash)
  let projection = null
  if (active) {
    requireMatch(fp.state === active.state_hash, 'catalog_drift')
    projection = await reconcile(q, s, id, info)
  } else {
    requireMatch(
      fp.empty &&
        !db.migrated &&
        !binding &&
        !publication &&
        !(await q('select from published_media limit 1')).rowCount,
      'unmanaged_destination',
    )
  }
  const changes = await plan(q, s, active ? s.data : undefined)
  requireMatch(!changes.conflicts.size, 'catalog_conflict')
  return {
    target: {
      db,
      storage: id,
      state: fp.state,
      binding,
      publication,
      revision: active?.revision ?? null,
      receipt: origin?.plan_digest ?? null,
      projection,
    },
    changes,
  }
}

export async function publish(q, s, id, changes, token) {
  await write(q, changes, s.data)
  if (s.reserved.length)
    await q(
      'insert into catalog_identities select * from jsonb_populate_recordset(null::catalog_identities,$1::jsonb)',
      [JSON.stringify(s.reserved)],
    )
  await q('update work_allocator set next_id=greatest(next_id,$1)', [s.nextId])
  const layout = order(s.data)
  const revision = (
    await q('insert into catalog_revisions(latest_count,active) values($1,true) returning id', [
      layout.latest_count,
    ])
  ).rows[0].id
  const fp = await fingerprint(q)
  await q(
    `insert into catalog_imports(revision_id,source_version,digest,state_hash,work_order,release_order,result,changes,media_status)
 values($1,$2,$3,$4,$5,$6,'applied',$7,'source_verified')`,
    [
      revision,
      s.data.version,
      s.digest,
      fp.state,
      layout.work_order,
      layout.release_order,
      changes.summary.changes,
    ],
  )
  await q(createOrigin)
  await q('insert into catalog_origin(revision_id,plan_digest,archive) values($1,$2,$3)', [
    revision,
    token,
    s.archive,
  ])
  await q('insert into media_binding(storage_id,revision_id) values($1,$2)', [id, revision])
  await q(
    'insert into published_media(work_id,role,version,revision_id) select work_id,role,version,$1 from asset_versions',
    [revision],
  )
  await q('insert into catalog_publication(storage_id,revision_id,manifest) values($1,$2,$3)', [
    id,
    revision,
    publicSnapshot(s),
  ])
  return reconcile(q, s, id, await status(q))
}
