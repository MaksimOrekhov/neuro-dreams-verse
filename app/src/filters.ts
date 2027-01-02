export type Filterable = {
  id: number
  name: string
  publishedAt: string
  theme: string
  themes?: string[]
  palette: string[]
  hair?: string
  light: string
}

export const colors = {
  Violet: '#a689ff',
  Blue: '#7cb7ff',
  Green: '#65cd99',
  Gold: '#ffcc76',
  Rose: '#fa92b4',
  Red: '#e55164',
  Silver: '#d5deef',
}
export type Color = keyof typeof colors
export const lighting = ['Bright', 'Soft', 'Dark'] as const
export const hair = ['Silver', 'Black', 'Blonde', 'Auburn', 'Violet'] as const
export const sorts = ['Newest', 'Oldest', 'Name A–Z', 'Name Z–A'] as const
export type Traits = {
  palette: Color[]
  light: (typeof lighting)[number]
  content?: 'scenery'
  hair?: (typeof hair)[number]
}
export type Criteria = { palette: Color[]; light: string; hair: string; sort: string }
export const defaults = (): Criteria => ({ palette: [], light: '', hair: '', sort: sorts[0] })

const key = (s: string) => s.toLowerCase().replaceAll(' ', '-').replaceAll('–', '-')
function option(options: readonly string[], value: string | null) {
  return options.find((o) => key(o) === value) || ''
}
export function readCriteria(args: URLSearchParams): Criteria {
  const values = args.get('palette')?.split(',') || []
  return {
    palette: (Object.keys(colors) as Color[]).filter((c) => values.includes(key(c))),
    light: option(lighting, args.get('light')),
    hair: option(hair, args.get('hair')),
    sort: option(sorts, args.get('sort')) || sorts[0],
  }
}
export function encodeCriteria(args: URLSearchParams, c: Criteria) {
  if (c.palette.length) args.set('palette', c.palette.map(key).join(','))
  if (c.light) args.set('light', key(c.light))
  if (c.hair) args.set('hair', key(c.hair))
  if (c.sort !== sorts[0]) args.set('sort', key(c.sort))
}
export function results<T extends Filterable>(
  pool: T[],
  tag: string,
  c: Criteria,
  order: 'catalog' | 'personal' | 'release' = 'catalog',
) {
  const list = pool.filter(
    (item) =>
      (tag === 'All' || (item.themes ?? [item.theme]).includes(tag)) &&
      (!c.palette.length || c.palette.some((tone) => item.palette.includes(tone))) &&
      (!c.light || c.light === item.light) &&
      (!c.hair || c.hair === item.hair),
  )
  if (c.sort === sorts[0] || c.sort === sorts[1]) {
    const newest = c.sort === sorts[0]
    if (order === 'personal') return newest ? list.reverse() : list
    return list.sort(
      (a, b) =>
        (a.publishedAt.localeCompare(b.publishedAt) || (order === 'release' ? 0 : a.id - b.id)) *
        (newest ? -1 : 1),
    )
  }
  return list.sort((a, b) => a.name.localeCompare(b.name, 'en') * (c.sort === sorts[2] ? 1 : -1))
}
