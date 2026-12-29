import { isDeepStrictEqual as same } from 'node:util'
import { roles, type Manifest, type Work, type Release } from '../../../app/src/content/schema.ts'
import { type Source } from './source.mts'
import { order, type Query } from './snapshot.mts'

function compare<T extends Work | Release>(items: T[], previous: T[]) {
  const byId = new Map(previous.map((item) => [item.id, item]))
  const ids = new Set(items.map((item) => item.id))
  const added = items.filter((item) => !byId.has(item.id))
  const updated = items.filter((item) => byId.has(item.id) && !same(item, byId.get(item.id)))
  const missing = previous.filter((item) => !ids.has(item.id))
  const affected = [...added, ...updated]
  return {
    byId,
    added,
    updated,
    affected,
    missing,
    counts: {
      ids: {
        added: added.map((x) => x.id),
        updated: updated.map((x) => x.id),
        missing: missing.map((x) => x.id),
      },
      added: added.length,
      updated: updated.length,
      unchanged: items.length - affected.length,
      missing: missing.length,
    },
  }
}

export async function plan(query: Query, source: Source, prior?: Manifest) {
  const { data, media } = source
  const conflicts = new Set<string>()
  const works = compare(data.works, prior?.works ?? [])
  const releases = compare(data.releases, prior?.releases ?? [])
  if (works.missing.length || releases.missing.length)
    conflicts.add('Missing entities require explicit retirement')
  const ledger = (
    await query<{ kind: string; public_id: string; slug: string; release_number: number | null }>(
      'select * from catalog_identities',
    )
  ).rows
  const reservedIds = new Set(ledger.map((r) => r.kind + ':' + r.public_id))
  const slugs = new Set(ledger.map((r) => r.kind + ':' + r.slug))
  const numbers = new Set(ledger.map((r) => r.release_number))
  for (const item of [...works.added, ...releases.added]) {
    const kind = typeof item.id === 'number' ? 'works:' : 'releases:'
    if (reservedIds.has(kind + item.id) || slugs.has(kind + item.slug))
      conflicts.add('Reserved ID or slug')
    if ('number' in item && numbers.has(item.number)) conflicts.add('Reserved release number')
  }
  for (const item of works.updated)
    if (works.byId.get(item.id)?.slug !== item.slug) conflicts.add('Immutable work slug')
  for (const item of releases.updated) {
    const old = releases.byId.get(item.id)!
    if (old.slug !== item.slug || old.number !== item.number)
      conflicts.add('Immutable release slug or number')
  }
  const existing = (
    await query<{
      object_key: string
      sha256: string
      width: number
      height: number
      bytes: string
    }>('select * from media_files')
  ).rows
  const keys = new Map(existing.map((v) => [v.sha256, v.object_key]))
  const known = new Map(existing.map((v) => [v.object_key, v.sha256]))
  const aliases = await query<{ public_key: string; sha256: string }>(
    'select distinct public_key,sha256 from asset_versions join media_files using(object_key) where public_key is not null',
  )
  for (const alias of aliases.rows) known.set(alias.public_key, alias.sha256)
  const files = []
  for (const [url, v] of media) {
    const key = url.slice(2)
    if (known.has(key) && known.get(key) !== v.sha256)
      conflicts.add('Changed bytes at immutable URL')
    if (!keys.has(v.sha256)) {
      keys.set(v.sha256, key)
      files.push({
        object_key: key,
        sha256: v.sha256,
        width: v.width,
        height: v.height,
        bytes: v.bytes,
        content_type: 'image/webp',
      })
    }
  }
  const versions = []
  for (const w of works.affected) {
    const previous = works.byId.get(w.id)
    for (const role of roles) {
      const v = w.variants[role]
      const before = previous?.variants[role]
      if (same(v, before)) continue
      if (before && before.version >= v.version)
        conflicts.add('Replacement requires a newer variant version')
      const key = keys.get(media.get(v.url)!.sha256)!
      versions.push({
        work_id: w.id,
        role,
        version: v.version,
        object_key: key,
        public_key: key === v.url.slice(2) ? null : v.url.slice(2),
      })
    }
  }
  const tags = works.affected.filter((w) => !same(w.tags, works.byId.get(w.id)?.tags))
  const palettes = works.affected.filter((w) => !same(w.palette, works.byId.get(w.id)?.palette))
  const swatches = releases.affected.filter(
    (r) => !same(r.swatches, releases.byId.get(r.id)?.swatches),
  )
  const members = releases.affected.filter(
    (r) =>
      !same(r.members, releases.byId.get(r.id)?.members) ||
      r.theme !== releases.byId.get(r.id)?.theme,
  )
  const changedMembers = new Set(members.map((r) => r.id))
  const featured = !same(data.home.featured, prior?.home.featured)
  const refreshPins = featured || data.home.featured.some((f) => changedMembers.has(f.release))
  const collections = !same(data.home.collections, prior?.home.collections)
  const layout = !prior || !same(order(data), order(prior))
  const themes = [
    ...new Set([
      ...data.works.map((w) => w.theme),
      ...data.releases.flatMap((r) => r.themes ?? []),
    ]),
  ]
  const beforeThemes = new Set(
    (await query<{ id: string }>('select id from themes')).rows.map((r) => r.id),
  )
  const additions = themes.filter((id) => !beforeThemes.has(id))
  const links = {
    covers: releases.affected.filter((r) => r.cover !== releases.byId.get(r.id)?.cover).length,
    tags: tags.length,
    palettes: palettes.length,
    swatches: swatches.length,
    members: members.length,
    featured,
    collections,
    layout,
    versions: versions.length,
  }
  const changes =
    works.affected.length +
    releases.affected.length +
    Number(layout) +
    Number(featured) +
    Number(collections)
  const summary = {
    workCount: data.works.length,
    releaseCount: data.releases.length,
    works: works.counts,
    releases: releases.counts,
    themes: themes.length,
    newThemes: additions.length,
    uniqueFiles: new Set([...media.values()].map((f) => f.sha256)).size,
    newFiles: files.length,
    links,
    changes,
  }
  return {
    summary,
    conflicts,
    works,
    releases,
    tags,
    palettes,
    swatches,
    members,
    refreshPins,
    collections,
    versions,
    files,
    additions,
  }
}
export type Plan = Awaited<ReturnType<typeof plan>>
