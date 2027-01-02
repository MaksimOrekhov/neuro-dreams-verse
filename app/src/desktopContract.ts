// The bridge can import this module without Vue, Node, or the live catalog.
import { themes, type Topic } from './content/schema.ts'
type Point = { x: number; y: number }
type Area = Point & { width: number; height: number }
type Composition = { focus?: Point; palette?: string[]; protectedAreas?: Area[] }

const ai = 'RealESRGAN_x4plus_anime_6B-x4-lanczos3'
export type DesktopFile = {
  path: string
  width: number
  height: number
  bytes: number
  sha256: string
  format: 'png' | 'webp'
  method: 'original' | 'diffusion-premium' | 'lanczos3' | typeof ai
  sourceSha256?: string
}
export type DesktopWork = Composition & {
  orientation: 'desktop'
  id: number
  slug: string
  title: string
  alt: string
  content: 'character' | 'scenery'
  thumb: DesktopFile
  preview: DesktopFile
  downloads: { qhd: DesktopFile; fullHd: DesktopFile; uhd?: DesktopFile }
}
export const premiumPublication = 'desktop.premiumQhd.publish.v1'
export type DesktopEdition = {
  publication?: typeof premiumPublication
  version: 1 | 2
  orientation: 'desktop'
  release: {
    description?: string
    themes?: Topic[]
    id: string
    slug: string
    title: string
    cover: number
    members: number[]
  }
  works: DesktopWork[]
}

// Studio WorkMeta coordinates are already normalized relative to the complete image.
// The local color centroid is not a trusted subject position.
export function studioComposition(meta: {
  subject?: [number, number]
  dominant: string[]
  accents: string[]
  regions?: { left: number; top: number; right: number; bottom: number }[]
  uncertain?: boolean
  cropRisk?: boolean
}): Composition {
  const result: Composition = {}
  if (meta.subject && !meta.uncertain && !meta.cropRisk) {
    const [x, y] = meta.subject
    result.focus = { x, y }
  }
  const colors = [...new Set([...meta.dominant, ...meta.accents])]
  if (colors.length) result.palette = colors
  if (meta.regions)
    result.protectedAreas = meta.regions.map(({ left, top, right, bottom }) => ({
      x: left,
      y: top,
      width: right - left,
      height: bottom - top,
    }))
  validateComposition(result)
  return result
}

// 'overlay' only permits attempting a placement. A renderer still has to test
// the projected protected areas and fall back outside if there is no safe side.
export function desktopComposition({ focus, palette, protectedAreas }: Composition) {
  const layout = focus && palette?.length && protectedAreas?.length ? 'overlay' : 'outside'
  return { layout, focus, palette, protectedAreas } as const
}

function check(ok: unknown, field: string): asserts ok {
  if (!ok) throw new Error('Invalid desktop edition: ' + field)
}
function fields(value: unknown, label: string, required: string, optional = '') {
  check(value && typeof value === 'object' && !Array.isArray(value), label)
  const keys = required.split(' ')
  const allowed = [...keys, ...(optional ? optional.split(' ') : [])]
  for (const name of keys) check(Object.hasOwn(value, name), label + '.' + name)
  for (const [name, v] of Object.entries(value))
    check(allowed.includes(name) && v !== undefined, label + '.' + name)
}
const unit = (v: number) => Number.isFinite(v) && v >= 0 && v <= 1
const positive = (v: number) => Number.isSafeInteger(v) && v > 0
const hash = (v: string) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
const slug = (v: string) => typeof v === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(v)
const text = (v: string) => typeof v === 'string' && v.trim().length > 0
function validateComposition({ focus, palette, protectedAreas }: Composition) {
  if (focus !== undefined) {
    fields(focus, 'focus', 'x y')
    check(unit(focus.x) && unit(focus.y), 'focus coordinates')
  }
  if (palette !== undefined) {
    check(Array.isArray(palette) && palette.length >= 1 && palette.length <= 8, 'palette length')
    for (const c of palette)
      check(typeof c === 'string' && /^#[a-f0-9]{6}$/i.test(c), 'palette color')
  }
  if (protectedAreas !== undefined) {
    check(Array.isArray(protectedAreas) && protectedAreas.length <= 64, 'protectedAreas')
    for (const box of protectedAreas) {
      fields(box, 'protectedArea', 'x y width height')
      const { x, y, width, height } = box
      check(
        unit(x) &&
          unit(y) &&
          unit(width) &&
          unit(height) &&
          width > 0 &&
          height > 0 &&
          x + width <= 1 &&
          y + height <= 1,
        'protectedArea bounds',
      )
    }
  }
}

function validateFiles(w: DesktopWork, paths: Set<string>, sharedMedia: boolean, premium: boolean) {
  fields(w.downloads, 'downloads', 'qhd fullHd', 'uhd')
  const { qhd, fullHd, uhd } = w.downloads
  function file(f: DesktopFile, role: string, width?: number) {
    const original = role === 'qhd'
    fields(
      f,
      role,
      'path width height bytes sha256 format method' + (original ? '' : ' sourceSha256'),
    )
    check(f.format === 'webp' || f.format === 'png', role + ' format')
    check(
      typeof f.path === 'string' &&
        /^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:png|webp)$/.test(f.path) &&
        f.path.endsWith('.' + f.format),
      role + ' path',
    )
    const key = f.path.toLowerCase()
    if (sharedMedia) check(f.path === 'media/' + f.sha256 + '.' + f.format, 'public media path')
    else check(!paths.has(key), 'duplicate path ' + f.path)
    paths.add(key)
    check(
      positive(f.width) &&
        positive(f.height) &&
        f.width * 9 === f.height * 16 &&
        (!width || f.width === width),
      role + ' dimensions',
    )
    check(positive(f.bytes) && hash(f.sha256), role + ' bytes/sha256')
    if (original) {
      check(
        f.format === 'png' &&
          (f.method === 'original' || (premium && f.method === 'diffusion-premium')),
        'qhd format/method',
      )
    } else {
      check(f.sourceSha256 === qhd.sha256 && f.sha256 !== qhd.sha256, role + ' sourceSha256')
      check(f.method === 'lanczos3' || (role === 'uhd' && f.method === ai), role + ' method')
    }
  }
  file(qhd, 'qhd', 2560)
  file(fullHd, 'fullHd', 1920)
  if (uhd !== undefined) file(uhd, 'uhd', 3840)
  file(w.thumb, 'thumb')
  file(w.preview, 'preview')
  check(
    w.thumb.width < w.preview.width && w.preview.width < fullHd.width,
    'thumb/preview dimensions',
  )
}

type Identities = {
  releases: readonly { id: string; slug: string }[]
  works: readonly { id: number; slug: string }[]
}

export function assertDesktopEdition(
  value: unknown,
  version: 1 | 2 = 1,
): asserts value is DesktopEdition {
  validateDesktopCatalog({ works: [], releases: [] }, [value], { transferVersion: version })
}

// Validate metadata and identity across the whole batch. A separate local file
// check must verify actual image headers, sizes and digests before any transfer.
export function validateDesktopCatalog(
  mobile: Identities,
  editions: unknown[],
  {
    sharedMedia = false,
    transferVersion = 1,
  }: { sharedMedia?: boolean; transferVersion?: 1 | 2 } = {},
): asserts editions is DesktopEdition[] {
  check(Array.isArray(editions), 'editions')
  const releaseIds = new Set(mobile.releases.map((r) => r.id))
  const releaseSlugs = new Set(mobile.releases.map((r) => r.slug))
  const ids = new Set(mobile.works.map((w) => w.id))
  const slugs = new Set(mobile.works.map((w) => w.slug))
  for (const entry of editions) {
    fields(entry, 'edition', 'version orientation release works', sharedMedia ? 'publication' : '')
    const edition = entry as DesktopEdition
    check(
      sharedMedia ? [1, 2].includes(edition.version) : edition.version === transferVersion,
      'version',
    )
    if (edition.publication !== undefined)
      check(edition.version === 2 && edition.publication === premiumPublication, 'publication')
    check(edition.orientation === 'desktop', 'orientation')
    const { release: r, works } = edition
    fields(r, 'release', 'id slug title cover members', 'description themes')
    if ('description' in r)
      check(
        typeof r.description === 'string' &&
          /^[A-Za-z0-9][A-Za-z0-9 .,!?'-]{0,299}$/.test(r.description),
        'release description',
      )
    if ('themes' in r) {
      const topics = r.themes
      check(
        Array.isArray(topics) &&
          topics.length > 0 &&
          topics.length <= themes.length &&
          new Set(topics).size === topics.length &&
          topics.every((t) => themes.includes(t)),
        'release themes',
      )
    }
    check(slug(r.id) && !releaseIds.has(r.id), 'release id')
    check(slug(r.slug) && !releaseSlugs.has(r.slug), 'release slug')
    releaseIds.add(r.id)
    releaseSlugs.add(r.slug)
    check(text(r.title), 'release title')
    check(Array.isArray(works) && works.length > 0, 'works')
    check(
      Array.isArray(r.members) && r.members.length === works.length && r.members.includes(r.cover),
      'release members/cover',
    )
    const paths = new Set<string>()
    for (const [i, w] of works.entries()) {
      fields(
        w,
        'work',
        'orientation id slug title alt content thumb preview downloads',
        'focus palette protectedAreas',
      )
      check(w.orientation === 'desktop', 'work orientation')
      check(w.content === 'character' || w.content === 'scenery', 'work content')
      check(positive(w.id) && !ids.has(w.id), 'work id')
      check(slug(w.slug) && !slugs.has(w.slug), 'work slug')
      check(w.id === r.members[i], 'work order')
      ids.add(w.id)
      slugs.add(w.slug)
      check(text(w.title) && text(w.alt), 'work title/alt')
      validateComposition(w)
      validateFiles(w, paths, sharedMedia, edition.version === 2)
    }
    if (edition.version === 2)
      check(
        works.some((w) => w.downloads.qhd.method === 'diffusion-premium'),
        'missing Premium work',
      )
  }
}
