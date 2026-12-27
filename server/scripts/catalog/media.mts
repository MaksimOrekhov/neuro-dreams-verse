import { manifest } from '../../src/catalog/contract.ts'
import { roles, validateManifest } from '../../../app/src/content/schema.ts'
import { limits } from '../../../app/src/mediaLimits.ts'
import { hashes } from '../../src/db/plan.ts'
import { assertIdentity, maxBytes, type Candidate, type Storage } from '../../src/media/storage.ts'
import { mediaUrl } from '../../src/media/url.ts'
import { relations, receipt, fingerprint, readManifest, type Query } from './snapshot.mts'
import {
  prepare,
  inspectMedia,
  recheckMedia,
  hash,
  digest,
  streamSource,
  publicRoot,
  type Media,
} from './source.mts'

type Options = { apply?: boolean; expect?: string; root?: string; verify?: boolean }
type Row = { work_id: string; role: (typeof roles)[number]; version: number; sha256: string }
const latest = `select work_id,role,version,sha256 from
 (select distinct on(work_id,role) * from asset_versions order by work_id,role,version desc) a
 join media_files using(object_key)`

async function snapshot(query: Query) {
  await query('begin isolation level repeatable read read only')
  try {
    await query("set local search_path=public,pg_temp;set local timezone='UTC'")
    const journal = await query('select version,hash from ndv_migrations order by version')
    if (
      journal.rows.length !== hashes.length ||
      journal.rows.some((r, i) => r.version !== i + 1 || r.hash !== hashes[i])
    )
      throw Error('migrations')
    const active = await receipt(query)
    if (!active || active.state_hash !== (await fingerprint(query, active.state_hash)).state)
      throw Error('catalog')
    const data = prepare(await readManifest(query, active))
    const { rows } = await query<Row>(latest + ' order by work_id,role')
    await query('commit')
    const works = new Map(data.works.map((w) => [String(w.id), w]))
    const media: Media = new Map()
    const objects: Media = new Map()
    let logicalBytes = 0
    for (const { work_id, role, version, sha256 } of rows) {
      const file = works.get(work_id)?.variants[role]
      if (
        !file ||
        version !== file.version ||
        file.bytes > maxBytes ||
        file.width * file.height > limits.master
      )
        throw Error('variant')
      mediaUrl(Number(work_id), role, version, sha256)
      const prior = media.get(file.url)
      if (prior && prior.sha256 !== sha256) throw Error('alias')
      const item = { ...file, sha256 }
      media.set(file.url, item)
      objects.set(sha256, item)
      logicalBytes += file.bytes
    }
    if (
      !rows.length ||
      rows.length !== works.size * roles.length ||
      digest(data, media) !== active.digest
    )
      throw Error('digest')
    return { data, media, objects, active, logicalBytes, rows }
  } catch (error) {
    await query('rollback')
    throw error
  }
}

export function publicSnapshot(plan: Pick<Awaited<ReturnType<typeof snapshot>>, 'data' | 'rows'>) {
  const data = structuredClone(plan.data)
  const byId = new Map(data.works.map((work) => [String(work.id), work]))
  for (const { work_id, role, version, sha256 } of plan.rows) {
    const work = byId.get(work_id)!
    // A single source descriptor can back several independently addressed roles.
    work.variants[role] = { ...work.variants[role], url: mediaUrl(work.id, role, version, sha256) }
  }
  validateManifest(data, 'api')
  return JSON.stringify(manifest.parse(data))
}

async function binding(query: Query, id: string) {
  const row = (
    await query<{ storage_id: string; revision_id: string }>(
      'select storage_id,revision_id from media_binding',
    )
  ).rows[0]
  if (row && row.storage_id !== id) throw Error('storage_mismatch')
  return row
}

export async function initialize(query: Query, store: Storage, adopt = false) {
  const bound = (await query('select storage_id from media_binding')).rows[0]
  if (bound) await assertIdentity(store, bound.storage_id)
  else await store.initialize({ adopt })
  return { mode: 'init', result: 'initialized', canApply: true }
}

async function finish(
  query: Query,
  plan: Awaited<ReturnType<typeof snapshot>>,
  apply: boolean,
  store: Storage,
  id: string,
  projection: string,
) {
  const { active, rows } = plan
  await query('begin')
  try {
    await query(
      "set local search_path=public,pg_temp;set local timezone='UTC';set local lock_timeout='5s'",
    )
    // Same order as migration/import. SHARE also fences direct SQL writers through commit.
    await query('select pg_advisory_xact_lock_shared(25001)')
    await query('select pg_advisory_xact_lock(25002)')
    if (
      apply &&
      (await query("select to_regclass('public.catalog_origin') as origin")).rows[0].origin
    )
      throw Error('migration_managed')
    await query('lock table ' + Object.keys(relations).join(',') + ',catalog_imports in share mode')
    await query('lock table published_media,media_binding in share row exclusive mode')
    const bound = await binding(query, id)
    const current = await receipt(query)
    if (current?.revision !== active.revision || current.digest !== active.digest)
      throw Error('revision')
    if (
      current.state_hash !== active.state_hash ||
      (await fingerprint(query, current.state_hash)).state !== current.state_hash
    )
      throw Error('catalog')
    // Exact equality of all catalog rows covers latest versions and their digests.
    const published =
      bound?.revision_id === active.revision &&
      (
        await query(
          `select count(*)=$2 and bool_and(coalesce(p.revision_id=$1 and p.version=a.version,false)) as ok
 from (${latest}) a full join published_media p using(work_id,role)`,
          [active.revision, rows.length],
        )
      ).rows[0].ok === true
    if (apply && !published) {
      await query(
        `insert into media_binding(storage_id,revision_id) values($1,$2)
 on conflict(singleton) do update set revision_id=excluded.revision_id`,
        [id, active.revision],
      )
      await query('delete from published_media')
      await query(
        `insert into published_media(work_id,role,version,revision_id)
 select work_id,role,version,$1 from (${latest}) a`,
        [active.revision],
      )
    }
    // Derive only from the verified DB plan. Rebuild the projection on upgrade
    // even if the existing NDV-029 media set itself has not changed.
    if (apply)
      await query(
        `insert into catalog_publication(storage_id,revision_id,manifest)
    values($1,$2,$3::jsonb) on conflict(singleton) do nothing`,
        [id, active.revision, projection],
      )
    await assertIdentity(store, id)
    await query('commit')
    return published
  } catch (error) {
    await query('rollback')
    throw error
  }
}

export async function syncMedia(query: Query, store: Storage, options: Options = {}) {
  const { apply = false, verify = false, root = publicRoot, expect } = options
  if (verify && apply) throw Error('options')
  if (apply) await guardSandbox(query)
  const id = await store.identity()
  await binding(query, id)
  const plan = await snapshot(query)
  const projection = publicSnapshot(plan)
  const { active, objects, data, media, logicalBytes, rows } = plan
  if (!verify && (await inspectMedia(data, root)).digest !== active.digest) throw Error('source')
  const missing = []
  let bytes = 0
  for (const file of objects.values()) {
    bytes += file.bytes
    if (!(await store.stat(file.sha256))) missing.push(file)
    else await store.verify(file)
  }
  const token = hash([
    'sync',
    id,
    active.revision,
    active.digest,
    missing.map((f) => f.sha256).sort(),
  ])
  if (expect !== undefined && expect !== token) throw Error('stale')
  let created = 0
  if (apply && missing.length) {
    // Shared maintenance lease only during writes. Does not conflict with imports,
    // HTTP, other writers or migrations. A disconnected session releases it.
    await query('select pg_advisory_lock_shared(25003)')
    try {
      for (const file of missing) {
        await assertIdentity(store, id)
        const input = streamSource(root, file)
        try {
          const pending = await store.stage(file, input)
          await assertIdentity(store, id)
          if (await pending.commit()) created++
        } finally {
          input.destroy()
        }
      }
    } finally {
      await query('select pg_advisory_unlock_shared(25003)')
    }
  }
  if (!verify) recheckMedia(media, root)
  if (apply) for (const file of objects.values()) await store.verify(file)
  const published = await finish(query, plan, apply, store, id, projection)
  const ready = apply || (published && !missing.length)
  return {
    mode: verify ? 'verify' : apply ? 'apply' : 'dry-run',
    revision: active.revision,
    digest: active.digest,
    token,
    works: data.works.length,
    releases: data.releases.length,
    variants: rows.length,
    unique: objects.size,
    bytes,
    logicalBytes,
    missing: missing.length,
    created,
    ready,
    status: ready ? 'ready' : missing.length ? 'missing_objects' : 'unpublished',
    canApply: !verify || ready,
  }
}

// A rehearsal has its own visibility mask and leases for uncommitted objects.
async function guardSandbox(query: Query) {
  if ((await query("select to_regclass('public.rehearsal') as sandbox")).rows[0].sandbox)
    throw Error('sandbox_managed')
}
const grace = 24 * 60 * 60 * 1000
async function candidates(query: Query, store: Storage) {
  const id = await store.identity()
  if (!(await binding(query, id))) throw Error('unpublished')
  const catalog = await receipt(query)
  if (!catalog) throw Error('catalog')
  const retained = new Set(
    (await query('select sha256 from media_files')).rows.map((r) => r.sha256),
  )
  const items: Candidate[] = []
  for await (const item of store.inventory()) {
    if (item.modified > Date.now() - grace || (item.kind === 'object' && retained.has(item.key)))
      continue
    items.push(item)
  }
  items.sort((a, b) => a.key.localeCompare(b.key))
  await assertIdentity(store, id)
  return {
    items,
    token: hash(['cleanup', id, catalog.revision, catalog.digest, items]),
    catalog,
    id,
  }
}

export async function cleanup(
  query: Query,
  store: Storage,
  { apply = false, expect }: Options = {},
) {
  if (apply) await guardSandbox(query)
  const { items, token, catalog, id } = await candidates(query, store)
  if ((apply || expect !== undefined) && expect !== token) throw Error('stale')
  if (apply) {
    await query('begin')
    try {
      await query("set local lock_timeout='3s'")
      await query('select pg_advisory_xact_lock(25003)')
      await query('lock table media_files,catalog_revisions,media_binding in share mode')
      const current = await receipt(query)
      const referenced = await query(
        'select 1 from media_files where sha256=any($1::text[]) limit 1',
        [items.filter((item) => item.kind === 'object').map((item) => item.key)],
      )
      if (
        current?.revision !== catalog.revision ||
        current.digest !== catalog.digest ||
        referenced.rowCount
      )
        throw Error('stale')
      if (!(await binding(query, id))) throw Error('unpublished')
      await assertIdentity(store, id)
      for (const item of items) await store.remove(item, id)
      await query('commit')
    } catch (error) {
      await query('rollback')
      throw error
    }
  }
  return {
    mode: apply ? 'apply' : 'dry-run',
    token,
    candidates: items.length,
    removed: apply ? items.length : 0,
    canApply: true,
  }
}
