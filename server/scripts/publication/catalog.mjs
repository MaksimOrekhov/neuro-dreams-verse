import { prepare, digest } from '../catalog/source.mts'
import { order, readManifest, receipt, relations, fingerprint } from '../catalog/snapshot.mts'
import { plan } from '../catalog/plan.mts'
import { write } from '../catalog/write.mts'
import { publicSnapshot } from '../catalog/media.mts'
import { files, requireState, summary } from './candidate.mjs'

// Retain every physical identity and version. Withdrawal only masks an edition
// and its exclusive works in the new visible snapshot.
export async function build(query, c, withdraw = false) {
  const active = await receipt(query)
  requireState(
    active && (withdraw || (active.revision === c.base && active.digest === c.sourceDigest)),
    'STALE_BASE',
  )
  const generation = (
    await query('select generation from catalog_publication where revision_id=$1', [
      active.revision,
    ])
  ).rows[0]?.generation
  requireState(generation)
  const prior = await readManifest(query, active)
  const rows = (
    await query(
      `select distinct on(work_id,role) work_id,role,version,sha256 from asset_versions join media_files using(object_key) order by work_id,role,version desc`,
    )
  ).rows
  const hidden = new Set(
    (
      await query(
        "select candidate->'entry'->'release'->>'id' as id from rehearsal where withdrawal is not null",
      )
    ).rows.map((r) => r.id),
  )
  const retired = new Set(
    prior.releases.filter((r) => hidden.has(r.id)).flatMap((r) => r.members.map(String)),
  )
  const media = new Map(),
    downloads = new Set()
  const byId = new Map(prior.works.map((w) => [String(w.id), w]))
  for (const r of rows) {
    const file = byId.get(r.work_id).variants[r.role]
    media.set(file.url, { ...file, sha256: r.sha256 })
    if (r.role === 'download' && !retired.has(r.work_id)) downloads.add(r.sha256)
  }
  requireState(digest(prior, media) === active.digest)
  const known = new Set(rows.map((r) => r.sha256))
  const { release, works } = c.entry
  let data = prior,
    changes
  if (!withdraw) {
    const ledger = (
      await query(
        'select next_id, (select max(release_number) from catalog_identities) as last from work_allocator',
      )
    ).rows[0]
    requireState(
      release.number === ledger.last + 1 &&
        works.every((w) => BigInt(w.id) >= BigInt(ledger.next_id)),
      'STALE_ASSIGNMENT',
    )
    for (const f of files(c)) {
      if (f.role === 'download') {
        requireState(!downloads.has(f.sha256), 'DUPLICATE_IMAGE')
        downloads.add(f.sha256)
      }
      media.set(f.url, f)
    }
    try {
      data = prepare({
        ...prior,
        works: [...prior.works, ...works],
        releases: [...prior.releases, release],
      })
    } catch {
      requireState(false, 'CATALOG_COLLISION')
    }
    changes = await plan(query, { data, media }, prior)
    requireState(
      !changes.conflicts.size &&
        changes.works.added.length === works.length &&
        changes.releases.added.length === 1,
      'RESERVED_IDENTITY',
    )
    for (const v of changes.versions)
      rows.push({
        ...v,
        work_id: String(v.work_id),
        sha256: media.get('./' + (v.public_key ?? v.object_key)).sha256,
      })
  }
  if (withdraw) hidden.add(release.id)
  const removed = new Set(
    data.releases.filter((r) => hidden.has(r.id)).flatMap((r) => r.members.map(String)),
  )
  const visible = {
    ...data,
    releases: data.releases.filter((r) => !hidden.has(r.id)),
    works: data.works.filter((w) => !removed.has(String(w.id))),
  }
  const projection = publicSnapshot({
    data: visible,
    rows: rows.filter((r) => !removed.has(r.work_id)),
  })
  return {
    active,
    generation,
    objects: [...new Map([...media.values()].map((f) => [f.sha256, f])).values()],
    data,
    changes,
    removed,
    projection,
    source: digest(data, media),
    summary: summary(c, known),
  }
}

export async function lockCatalog(query) {
  await query("set local lock_timeout='5s'")
  await query('select pg_advisory_xact_lock_shared(25001)')
  await query('select pg_advisory_xact_lock(25002)')
  await query(
    'lock table ' +
      Object.keys(relations).join(',') +
      ',catalog_imports,published_media,media_binding,catalog_publication in share row exclusive mode',
  )
}
export async function publish(query, prepared, storage) {
  const { active, data, changes, removed, projection, source } = prepared
  const current = await receipt(query)
  requireState(
    current?.revision === active.revision &&
      current.digest === active.digest &&
      current.state_hash === active.state_hash &&
      (
        await query('select 1 from catalog_publication where revision_id=$1 and generation=$2', [
          active.revision,
          prepared.generation,
        ])
      ).rowCount === 1,
  )
  if (changes) await write(query, changes, data)
  await query('update catalog_revisions set active=false where active')
  const revision = (
    await query('insert into catalog_revisions(latest_count,active) values($1,true) returning id', [
      data.home.latestCount,
    ])
  ).rows[0].id
  const layout = order(data)
  await query(
    `insert into catalog_imports(revision_id,source_version,digest,state_hash,work_order,release_order,result,changes,media_status)
values($1,1,$2,$3,$4,$5,'applied',$6,'source_verified')`,
    [
      revision,
      source,
      (await fingerprint(query)).state,
      layout.work_order,
      layout.release_order,
      changes?.summary.changes ?? 1,
    ],
  )
  await query('update media_binding set revision_id=$1 where storage_id=$2', [revision, storage])
  await query('delete from published_media')
  await query(
    `insert into published_media(work_id,role,version,revision_id)
select work_id,role,max(version),$1 from asset_versions where not(work_id=any($2::bigint[])) group by work_id,role`,
    [revision, [...removed]],
  )
  await query(
    'insert into catalog_publication(storage_id,revision_id,manifest) values($1,$2,$3::jsonb)',
    [storage, revision, projection],
  )
  return revision
}
