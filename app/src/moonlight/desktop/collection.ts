import { desktopComposition, type DesktopWork } from '../../desktopContract'
import type { loadDesktop } from '../../desktopCatalog'
import { downloadOptions, type Download } from './desktopFiles'

type Source = NonNullable<Awaited<ReturnType<typeof loadDesktop>>>
type DisplayWork = Pick<
  DesktopWork,
  'id' | 'slug' | 'title' | 'alt' | 'focus' | 'protectedAreas' | 'palette'
>
export type Artwork = DisplayWork & {
  description?: string
  topics: string[]
  theme: string
  colors: string[]
  cover: boolean
  dimensions: string
  ratio: string
  resolutions: string[]
  files: Download[]
  aspect: number
  image: string
  thumbnail: string
  lighting: Record<string, string>
  text: string
}

export function illumination(accent: string) {
  return { '--light': accent, '--ink': 'color-mix(in srgb, ' + accent + ' 48%, white)' }
}

export function tone(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  const max = Math.max(r, g, b)
  const span = max - Math.min(r, g, b)
  if (span < 22) return 'Silver'
  const h =
    ((max === r ? (g - b) / span : max === g ? 2 + (b - r) / span : 4 + (r - g) / span) * 60 +
      360) %
    360
  return h < 16 || h >= 345
    ? 'Red'
    : h < 68
      ? 'Gold'
      : h < 170
        ? 'Green'
        : h < 252
          ? 'Blue'
          : h < 298
            ? 'Violet'
            : 'Rose'
}

export function collection(source: Source): Artwork[] {
  return [...source.snapshot.editions].reverse().flatMap(({ release, works }) =>
    works.map((work) => {
      const { width, height } = work.downloads.qhd
      const palette = work.palette ?? []
      const colors = [...new Set(palette.map(tone))]
      const theme = work.content === 'character' ? 'Character' : 'Scenery'
      const accent = palette.at(-1) ?? '#59a9ff'
      return {
        ...work,
        description: release.description,
        topics: release.themes ?? [],
        theme,
        colors,
        cover: work.id === release.cover,
        dimensions:
          width +
          ' × ' +
          height +
          (work.downloads.qhd.method === 'diffusion-premium' ? ' · Premium QHD' : ''),
        ratio: '16:9', // required by Desktop Edition v1
        resolutions: ['Full HD', 'QHD', ...(work.downloads.uhd ? ['4K'] : [])],
        files: downloadOptions(work, source.mediaUrl),
        aspect: width / height,
        image: source.mediaUrl(work.preview),
        thumbnail: source.mediaUrl(work.thumb),
        lighting: illumination(accent),
        text: [
          work.title,
          work.alt,
          theme,
          release.title,
          ...(release.themes ?? []),
          ...(release.description ? [release.description] : []),
          ...colors,
        ]
          .join(' ')
          .toLowerCase(),
      }
    }),
  )
}

// The hero is an independent selection. Nothing below reads its live index.
export function featured(items: Artwork[]) {
  return [...items.filter((w) => w.cover), ...items.filter((w) => !w.cover)].slice(0, 7)
}

export function placement(work: DisplayWork, width: number, height: number, nav: number) {
  const { focus, protectedAreas, layout } = desktopComposition(work)
  if (layout === 'outside' || !focus || !protectedAreas || !width || !height)
    return { side: 'outside' }
  // Project cover at the actual stage size, accounting for the masthead,
  // both caption columns and the fixed bottom control strip.
  const w = Math.max(width, (height * 16) / 9),
    h = (w * 9) / 16
  const x = focus.x,
    y = focus.y
  const anchorY = y < 0.4 ? 0 : y
  const left = (width - w) * x,
    top = (height - h) * anchorY
  const boxes = [...protectedAreas, { ...focus, width: 0, height: 0 }].map((b) => ({
    l: left + w * b.x,
    r: left + w * (b.x + b.width),
    t: top + h * b.y,
    b: top + h * (b.y + b.height),
  }))
  const safe = boxes.every((b) => b.l >= 0 && b.r <= width && b.t >= nav + 6 && b.b <= height - 108)
  const reserved = Math.max(width * 0.46, (width - 1860) / 2 + 790)
  const side = !safe
    ? 'outside'
    : boxes.every((b) => b.l > reserved)
      ? 'left'
      : boxes.every((b) => b.r < width - reserved)
        ? 'right'
        : 'outside'
  return { side, position: x * 100 + '% ' + anchorY * 100 + '%' }
}
