import type { Manifest, Work, Release } from '../../../app/src/content/schema.ts'
import type { Plan } from './plan.mts'
import { type Query, type relations } from './snapshot.mts'

function workRow(w: Work) {
  const [portrait_x, portrait_y] = w.portrait.split(' ').map(parseFloat)
  const [landscape_x, landscape_y] = w.landscape.split(' ').map(parseFloat)
  return {
    id: w.id,
    slug: w.slug,
    title: w.title,
    theme: w.theme,
    published_at: w.publishedAt,
    alt: w.alt,
    hair: w.hair ?? null,
    light: w.light,
    tint: w.tint,
    character_id: w.characterId ?? null,
    portrait_x,
    portrait_y,
    landscape_x,
    landscape_y,
  }
}
function releaseRow(r: Release) {
  return {
    id: r.id,
    slug: r.slug,
    number: r.number,
    title: r.title,
    description: r.description,
    theme: r.theme,
    themes: r.themes ?? null,
    cover: r.cover,
    published_at: r.publishedAt,
  }
}

export async function write(query: Query, p: Plan, data: Manifest) {
  // Table and column names come only from the fixed mappings here. Values are bound JSON.
  async function bulk(table: keyof typeof relations, rows: object[], update = false) {
    for (let i = 0; i < rows.length; i += 1000) {
      const values = [JSON.stringify(rows.slice(i, i + 1000))]
      const records = `jsonb_populate_recordset(null::${table},$1::jsonb)`
      if (update) {
        const set = Object.keys(rows[0])
          .filter((k) => !['id', 'slug', 'number'].includes(k))
          .map((k) => k + '=s.' + k)
          .join(',')
        await query(
          `update ${table} t set ${set} from ${records} s where t.id=s.id and t is distinct from s`,
          values,
        )
      } else await query(`insert into ${table} select * from ${records}`, values)
    }
  }
  await bulk(
    'themes',
    p.additions.map((id) => ({ id })),
  )
  if (p.refreshPins) await query('delete from home_featured')
  if (p.collections) await query('delete from home_collections')
  if (p.members.length)
    await query('delete from release_members where release_id=any($1::text[])', [
      p.members.map((r) => r.id),
    ])
  // Advance the transactional high-water mark once. Public order is stored separately.
  const additions = p.works.added.map(workRow)
  if (additions.length) {
    const high = additions.reduce((max, w, i) => (w.id > additions[max].id ? i : max), 0)
    const first = additions[0]
    additions[0] = additions[high]
    additions[high] = first
  }
  await bulk('works', additions)
  await bulk('works', p.works.updated.map(workRow), true)
  await bulk('releases', p.releases.added.map(releaseRow))
  await bulk('releases', p.releases.updated.map(releaseRow), true)
  if (p.tags.length)
    await query('delete from work_tags where work_id=any($1::bigint[])', [p.tags.map((w) => w.id)])
  if (p.palettes.length)
    await query('delete from work_palette where work_id=any($1::bigint[])', [
      p.palettes.map((w) => w.id),
    ])
  if (p.swatches.length)
    await query('delete from release_swatches where release_id=any($1::text[])', [
      p.swatches.map((r) => r.id),
    ])
  await bulk(
    'work_tags',
    p.tags.flatMap((w) => w.tags.map((tag, position) => ({ work_id: w.id, tag, position }))),
  )
  await bulk(
    'work_palette',
    p.palettes.flatMap((w) =>
      w.palette.map((tone, position) => ({ work_id: w.id, tone, position })),
    ),
  )
  await bulk(
    'release_swatches',
    p.swatches.flatMap((r) =>
      r.swatches.map((color, position) => ({ release_id: r.id, color, position })),
    ),
  )
  await bulk(
    'release_members',
    p.members.flatMap((r) =>
      r.members.map((work_id, position) => ({
        release_id: r.id,
        work_id,
        position,
        theme: r.theme,
      })),
    ),
  )
  if (p.refreshPins)
    await bulk(
      'home_featured',
      data.home.featured.map((f, position) => ({
        release_id: f.release,
        work_id: f.work,
        position,
      })),
    )
  if (p.collections)
    await bulk(
      'home_collections',
      data.home.collections.map((release_id, position) => ({ release_id, position })),
    )
  await bulk('media_files', p.files)
  await bulk('asset_versions', p.versions)
  await query('set constraints all immediate')
}
