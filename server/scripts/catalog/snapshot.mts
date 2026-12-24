import type { PoolClient } from 'pg'
import type { Manifest, Work, Release } from '../../../app/src/content/schema.ts'
import { hash, ImportError } from './source.mts'

export type Query = PoolClient['query']
export const relations = {
  themes: 'id',
  works: 'id',
  releases: 'id',
  release_members: 'release_id,position',
  work_tags: 'work_id,position',
  work_palette: 'work_id,position',
  release_swatches: 'release_id,position',
  home_collections: 'position',
  home_featured: 'position',
  media_files: 'object_key',
  asset_versions: 'work_id,role,version',
  catalog_identities: 'kind,public_id',
  work_allocator: 'singleton',
  catalog_revisions: 'id',
}
// A deterministic fingerprint also covers retired IDs, historical assets and rank gaps
// that cannot be detected by comparing the projected manifest alone.
const fingerprintSql = Object.entries(relations)
  .map(
    ([table, order]) =>
      `select '${table}' as name,${table === 'work_allocator' ? 'case when count(*)=1 and min(next_id)=0 then 0 else 1 end' : 'count(*)::int'} as n,
 encode(sha256(convert_to(string_agg(encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex'),'' order by ${order}),'UTF8')),'hex') as h
 from ${table} t`,
  )
  .join(' union all ')
export async function fingerprint(query: Query) {
  const rows = (await query<{ name: string; n: number; h: string }>(fingerprintSql)).rows
  return {
    state: hash(Object.fromEntries(rows.map((r) => [r.name, r.h]))),
    empty: rows.every((r) => !r.n),
  }
}
export type Receipt = {
  revision: string
  digest: string
  state_hash: string
  source_version: 1
  work_order: string[]
  release_order: string[]
  latest_count: number
}
export async function receipt(query: Query) {
  return (
    await query<Receipt>(`select i.*,r.id as revision,r.latest_count from catalog_revisions r
 join catalog_imports i on i.revision_id=r.id where r.active`)
  ).rows[0]
}
export type Order = Pick<
  Receipt,
  'work_order' | 'release_order' | 'latest_count' | 'source_version'
>
export function order(data: Manifest): Order {
  return {
    work_order: data.works.map((w) => String(w.id)),
    release_order: data.releases.map((r) => r.id),
    latest_count: data.home.latestCount,
    source_version: data.version,
  }
}
// Caller holds one repeatable-read snapshot or all writer locks.
export async function readManifest(query: Query, layout: Order): Promise<Manifest> {
  // Group each one-to-many relation independently. Keyed assembly avoids a
  // multiplicative join or a repeated scan while fresh tables lack statistics.
  const entries = (
    await query<{ entry: Work }>(`select jsonb_strip_nulls(jsonb_build_object(
   'id',id,'slug',slug,'title',title,'alt',alt,'theme',theme,'publishedAt',published_at,
   'tint',tint,'hair',hair,'light',light,'characterId',character_id,'portrait',portrait_x||'% '||portrait_y||'%',
   'landscape',landscape_x||'% '||landscape_y||'%')) as entry from works`)
  ).rows
  const byId = new Map(entries.map(({ entry }) => [String(entry.id), entry]))
  const tags = await query<{ work_id: string; tags: string[] }>(
    'select work_id,array_agg(tag order by position) tags from work_tags group by work_id',
  )
  for (const row of tags.rows) byId.get(row.work_id)!.tags = row.tags
  const tones = await query<{ work_id: string; tones: Work['palette'] }>(
    'select work_id,array_agg(tone order by position) tones from work_palette group by work_id',
  )
  for (const row of tones.rows) byId.get(row.work_id)!.palette = row.tones
  const variants = await query<{
    work_id: string
    files: Work['variants']
  }>(`select work_id,jsonb_object_agg(role,jsonb_build_object('url','./'||coalesce(public_key,object_key),'format','webp',
   'width',width,'height',height,'bytes',bytes,'version',version)) as files
   from (select distinct on (work_id,role) work_id,role,version,object_key,public_key
   from asset_versions order by work_id,role,version desc) current_variants
   join media_files using(object_key) group by work_id`)
  for (const row of variants.rows) byId.get(row.work_id)!.variants = row.files
  const works = layout.work_order.map((id) => byId.get(id)!)
  if (works.length !== byId.size || works.some((w) => !w))
    throw new ImportError('Unexpected work set')
  const releases = (
    await query<{ entry: Release }>(
      `select jsonb_build_object('id',r.id,'slug',slug,'theme',theme,'title',title,'description',description,
 'publishedAt',published_at,'number',number,'cover',cover,'members',members,'swatches',swatches) as entry
 from unnest($1::text[]) with ordinality ord(id,pos) join releases r using(id)
 join (select release_id,array_agg(work_id order by position) members from release_members group by release_id) m on m.release_id=r.id
 join (select release_id,array_agg(color order by position) swatches from release_swatches group by release_id) s on s.release_id=r.id
 order by ord.pos`,
      [layout.release_order],
    )
  ).rows.map((r) => r.entry)
  const home = (
    await query<Manifest['home']>(
      `select
 (select jsonb_agg(jsonb_build_object('work',work_id,'release',release_id) order by position) from home_featured) as featured,
 (select array_agg(release_id order by position) from home_collections) as collections,
 $1::integer as "latestCount"`,
      [layout.latest_count],
    )
  ).rows[0]
  return { version: layout.source_version, works, releases, home }
}
export async function readSnapshot(client: PoolClient) {
  const query = client.query.bind(client)
  await query(
    "begin isolation level repeatable read read only; set local timezone='UTC'; set local search_path=public,pg_temp",
  )
  try {
    const layout = await receipt(query)
    if (!layout || (await fingerprint(query)).state !== layout.state_hash)
      throw new ImportError('No intact imported snapshot')
    const data = await readManifest(query, layout)
    await query('commit')
    return data
  } catch (e) {
    await query('rollback')
    throw e
  }
}
