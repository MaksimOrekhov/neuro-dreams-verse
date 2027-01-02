import { checkDownload } from '../mediaLimits.ts'
import { colors, hair, lighting, type Traits } from '../filters.ts'

export const themes = [
  'Fantasy',
  'Mythology',
  'Celestial',
  'Gothic',
  'Nature',
  'Fashion',
  'Cyberpunk',
  'Sci-Fi',
  'Warriors',
  'Royalty',
  'Urban',
  'Seasonal',
] as const
export type Topic = (typeof themes)[number]
export type Theme = Topic | 'Myth'
export const canonicalTheme = (value: Theme): Topic => (value === 'Myth' ? 'Mythology' : value)
export const themeDescriptions: Record<Topic, string> = {
  Fantasy: 'Imaginary worlds, magic, elves and other fantasy characters.',
  Mythology:
    'Myths, folklore, deities and legendary creatures. Elves or magic alone are insufficient.',
  Celestial:
    'Space, stars, moons or other astronomical motifs central to the series. A circular backdrop, halo or title alone is insufficient.',
  Gothic: 'Dark romantic imagery, gothic dress, architecture or supernatural horror.',
  Nature: 'Plants, wildlife or landscapes central to the series.',
  Fashion: 'The series foregrounds styling, outfits, fabrics or accessories.',
  Cyberpunk: 'High-tech dystopias, cybernetics or futuristic street culture.',
  'Sci-Fi': 'Science fiction, advanced technology, spacecraft or speculative futures.',
  Warriors: 'Fighters, martial roles, weapons or armour central to the series.',
  Royalty: 'Queens, princesses, regalia, thrones or court life.',
  Urban: 'City life, street scenes or metropolitan settings.',
  Seasonal: 'A distinct season, holiday or seasonal tradition.',
}
export const roles = ['thumb', 'preview', 'download'] as const
export type Variant = {
  url: string
  version: number
  format: 'webp'
  width: number
  height: number
  bytes: number
}
type Entry = { slug: string; title: string; theme: Theme; publishedAt: string }
export type Work = Entry &
  Traits & {
    id: number
    alt: string
    tags: string[]
    characterId?: string
    tint: string
    portrait: string
    landscape: string
    variants: Record<(typeof roles)[number], Variant>
  }
export type Release = Entry & {
  themes?: Topic[]
  id: string
  number: number
  description: string
  swatches: string[]
  cover: number
  members: number[]
}
export type Manifest = {
  version: 1
  works: Work[]
  releases: Release[]
  home: {
    featured: { work: number; release: string }[]
    collections: string[]
    latestCount: number
  }
}

function check(ok: unknown, field: string): asserts ok {
  if (!ok) throw new Error('Invalid catalog: ' + field)
}
const text = (v: unknown) => typeof v === 'string' && v.trim().length > 0
const positive = (v: number) => Number.isSafeInteger(v) && v > 0
const identifier = (v: string) => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(v)
// Release IDs are ASCII, so length also measures their UTF-8 storage budget.
export const indexedBytes = 2600
export const releaseId = (v: string) => identifier(v) && v !== 'All' && v.length <= indexedBytes
const hex = (v: string) => typeof v === 'string' && /^#[a-f0-9]{6}$/i.test(v)
const point = (v: string) => typeof v === 'string' && /^(100|[1-9]?\d)% (100|[1-9]?\d)%$/.test(v)
function unique(values: unknown[], field: string) {
  check(Array.isArray(values) && values.length > 0 && new Set(values).size === values.length, field)
}
export function validateThemes({ theme, themes: values }: Pick<Release, 'theme' | 'themes'>) {
  check(theme === 'Myth' || themes.includes(theme), 'theme')
  if (values === undefined) return
  unique(values, 'release themes')
  check(values[0] === theme && values.every((value) => themes.includes(value)), 'release themes')
}
function entries(items: (Entry & { id: string | number })[], kind: string) {
  check(Array.isArray(items), kind)
  unique(
    items.map((i) => i.id),
    kind + ' IDs',
  )
  unique(
    items.map((i) => i.slug),
    kind + ' slugs',
  )
  for (const item of items) {
    check(!('orientation' in item), kind + ' orientation')
    const key = kind + ' ' + item.id
    check(text(item.slug) && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(item.slug), key + ' slug')
    check(
      text(item.title) && (item.theme === 'Myth' || themes.includes(item.theme)),
      key + ' title/theme',
    )
    const date = item.publishedAt
    check(
      text(date) &&
        /^\d{4}-\d\d-\d\d$/.test(date) &&
        Number.isFinite(Date.parse(date)) &&
        new Date(date).toISOString().slice(0, 10) === date,
      key + ' date',
    )
  }
}

function apiVariant(file: Variant, id: number, role: string) {
  const match = /^\/media\/v1\/(\d+)-(thumb|preview|download)-(\d+)-[a-f0-9]{64}\.webp$/.exec(
    file.url,
  )
  return match && match[1] === String(id) && match[2] === role && match[3] === String(file.version)
}
export type UrlMode = 'static' | 'api'
export function validateManifest(data: Manifest, mode: UrlMode = 'static') {
  check(data?.version === 1, 'version')
  check(!('orientation' in data), 'manifest orientation')
  entries(data.works, 'work')
  entries(data.releases, 'release')
  const files = new Map<string, string>()
  for (const w of data.works) {
    const key = 'work ' + w.id
    check(!('themes' in w), key + ' themes')
    check(Number.isSafeInteger(w.id) && w.id >= 0 && text(w.alt), key + ' ID/alt')
    check(w.characterId === undefined || identifier(w.characterId), key + ' character')
    unique(w.tags, key + ' tags')
    check(w.tags.every(text), key + ' tags')
    check(hex(w.tint) && point(w.portrait) && point(w.landscape), key + ' tint/focal points')
    unique(w.palette, key + ' palette')
    check(
      w.palette.every((c) => text(c) && Object.hasOwn(colors, c)) &&
        lighting.includes(w.light) &&
        (w.content === 'scenery'
          ? !('hair' in w) && !('characterId' in w)
          : !('content' in w) && w.hair !== undefined && hair.includes(w.hair)),
      key + ' traits',
    )
    for (const role of roles) {
      const v = w.variants?.[role]
      check(
        v &&
          v.format === 'webp' &&
          text(v.url) &&
          (mode === 'api'
            ? apiVariant(v, w.id, role)
            : /^\.\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.webp$/.test(v.url)) &&
          [v.version, v.width, v.height, v.bytes].every(positive),
        key + ' ' + role,
      )
      const signature = [w.id, v.version, v.width, v.height, v.bytes].join(':')
      check(
        !files.has(v.url) || files.get(v.url) === signature,
        key + ' conflicting asset ' + v.url,
      )
      files.set(v.url, signature)
    }
    checkDownload(w.variants.download, key + ' ' + w.slug)
  }
  const works = new Map(data.works.map((w) => [w.id, w]))
  unique(
    data.releases.map((r) => r.number),
    'release numbers',
  )
  for (const r of data.releases) {
    const key = 'release ' + r.id
    validateThemes(r)
    check(releaseId(r.id) && positive(r.number) && text(r.description), key + ' metadata')
    unique(r.swatches, key + ' swatches')
    check(r.swatches.every(hex), key + ' swatches')
    unique(r.members, key + ' members')
    check(
      r.members.includes(r.cover) && r.members.every((id) => works.get(id)?.theme === r.theme),
      key + ' cover/membership',
    )
  }
  const releases = new Map(data.releases.map((r) => [r.id, r]))
  const home = data.home
  check(positive(home?.latestCount) && Array.isArray(home.featured), 'home')
  unique(
    home.featured.map((f) => f.work),
    'featured works',
  )
  for (const f of home.featured)
    check(releases.get(f.release)?.members.includes(f.work), 'featured membership')
  unique(home.collections, 'featured collections')
  check(
    home.collections.every((id) => releases.has(id)),
    'featured collection reference',
  )
}
