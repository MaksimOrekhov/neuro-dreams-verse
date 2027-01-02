import type { LocationQuery } from 'vue-router'
import { byId, collections, deck, works, type Collection, type Work } from './catalog'
import {
  colors as paletteColors,
  sorts as labels,
  readCriteria,
  encodeCriteria,
  results,
  type Color,
  type Criteria,
  type Filterable,
} from '../filters'
import { snapshot } from '../snapshot'
import { themes } from '../content/schema'

export const colors: Record<string, string> = paletteColors
export const sorts = {
  newest: labels[0],
  oldest: labels[1],
  'name-a-z': labels[2],
  'name-z-a': labels[3],
}
export const sortOptions = Object.entries(sorts).map(([value, label]) => ({ value, label }))
export type Filters = {
  theme: string
  palette: string[]
  light: string
  hair: string
  sort: keyof typeof sorts
}
export type Options = Record<Exclude<keyof Filters, 'sort'>, string[]>

const distinct = (items: string[]) => Array.from(new Set(items.filter(Boolean))).sort()
export type Searchable = Filterable & { title: string; tags: string[] }
export function choices(pool: Searchable[]): Options {
  return {
    theme: distinct(pool.flatMap((w) => w.themes ?? [w.theme])),
    palette: distinct(pool.flatMap((w) => w.palette)),
    light: distinct(pool.map((w) => w.light)),
    hair: distinct(pool.flatMap((w) => (w.hair ? [w.hair] : []))),
  }
}
export function blank(sort: Filters['sort'] = 'newest'): Filters {
  return { theme: '', palette: [], hair: '', light: '', sort }
}

// Preserve the production URL format, including existing bookmarked multi-color searches.
function criteria(filter: Filters): Criteria {
  return {
    light: filter.light,
    hair: filter.hair,
    palette: filter.palette.filter((color): color is Color => Object.hasOwn(colors, color)),
    sort: sorts[filter.sort],
  }
}
export function readFilters(query: LocationQuery, options: Options, fullGallery = false): Filters {
  const params = new URLSearchParams()
  for (const [key, values] of Object.entries(query)) {
    const value = Array.isArray(values) ? values[0] : values
    if (value) params.set(key, value.toLowerCase())
  }
  if (params.get('theme') === 'myth') params.set('theme', 'mythology')
  // A bookmarked category can become empty when an edition is reclassified.
  // Keep the filter until it is cleared, without adding empty options to the menu.
  const allowed = fullGallery ? themes : options.theme
  const { hair, light, palette } = readCriteria(params)
  const sort = params.get('sort') || ''
  return {
    theme: allowed.find((value) => value.toLowerCase() === params.get('theme')) ?? '',
    hair,
    light,
    palette,
    sort: Object.hasOwn(sorts, sort) ? (sort as Filters['sort']) : 'newest',
  }
}
export function writeFilters(filter: Filters) {
  const params = new URLSearchParams()
  encodeCriteria(params, criteria(filter))
  return {
    theme: filter.theme.toLowerCase() || undefined,
    hair: params.get('hair') || undefined,
    light: params.get('light') || undefined,
    palette: params.get('palette') || undefined,
    sort: params.get('sort') || undefined,
  }
}
const words = (query: string) => query.trim().toLowerCase().split(/\s+/).filter(Boolean)
const keywords = (work: Searchable, topics = work.themes ?? [work.theme]) =>
  [work.title, ...topics, work.light, work.hair, ...work.palette, ...work.tags]
    .join(' ')
    .toLowerCase()

export function findCollections(pool: Collection[], query: string) {
  const terms = words(query)
  if (!terms.length) return pool
  return pool.filter((c) => {
    const text = [
      c.title,
      c.description,
      ...c.themes,
      ...c.members.map((id) => keywords(byId(id), [])),
    ]
      .join(' ')
      .toLowerCase()
    return terms.every((t) => text.includes(t))
  })
}
export function filterWorks<T extends Searchable>(
  pool: T[],
  query: string,
  filter: Filters,
  release = false,
): T[] {
  const terms = words(query)
  const matches = !terms.length
    ? pool
    : pool.filter((w) => {
        const text = keywords(w)
        return terms.every((term) => text.includes(term))
      })
  return results(matches, filter.theme || 'All', criteria(filter), release ? 'release' : 'catalog')
}

export function relatedTo(group: Work[], exclude: number[]) {
  const skip = new Set(exclude)
  const palette = new Set(group.flatMap((w) => w.palette))
  const light = new Set(group.map((w) => w.light))
  return works
    .filter((w) => !skip.has(w.id))
    .map((w) => ({
      w,
      score: w.palette.filter((c) => palette.has(c)).length * 2 + Number(light.has(w.light)),
    }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.w.id - b.w.id)
    .slice(0, 4)
    .map(({ w }) => w)
}
export function relatedCollection(group: Collection) {
  const volume = snapshot.value.volumes.find((v) => v.id === group.id)
  return volume?.related.map((item) => byId(item.id)) ?? []
}
export const collectionLink = (c: Collection) => '/collections/' + c.slug
export const countWorks = (n: number) => n + (n === 1 ? ' artwork' : ' artworks')
export const dimensions = (w: Work) => w.width + ' × ' + w.height
export const fileSize = (w: Work) => (w.bytes ? w.bytes.toLocaleString('en') + ' bytes' : '')

export function filterLibrary<T extends Searchable>(pool: T[], query: string, filter: Filters) {
  const result = filterWorks(pool, query, filter)
  if (filter.sort.startsWith('name-')) return result
  const allowed = new Set(result.map((w) => w.id))
  const ordered = pool.filter((w) => allowed.has(w.id))
  return filter.sort === 'oldest' ? ordered.reverse() : ordered
}

// Resolve a legacy ?art entry against the same source list as the page being restored.
export function sourceOrder(
  parent: { name?: unknown; params: Record<string, unknown>; query: LocationQuery },
  slug?: string,
) {
  const { name, params, query } = parent
  if (
    name === 'home' &&
    !['q', 'theme', 'palette', 'light', 'hair', 'sort'].some((key) => query[key])
  )
    return deck.map((w) => w.id)
  const group =
    name === 'collection' && collections.find((c) => c.slug === String(params.slug).toLowerCase())
  if (group && slug) {
    const related = relatedCollection(group)
    if (related.some((w) => w.slug === slug)) return related.map((w) => w.id)
  }
  const pool = group ? group.members.map(byId) : works
  const options = choices(pool)
  if (group) options.theme = []
  return filterWorks(
    pool,
    typeof query.q === 'string' ? query.q : '',
    readFilters(query, options, !group),
    !!group,
  ).map((w) => w.id)
}
