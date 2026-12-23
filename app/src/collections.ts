import { artworks, themes, type Theme } from './catalog'

const details: Record<Theme, [number, string, string[]]> = {
  Celestial: [
    0,
    'Moonlight catches on silver filigree. Across the sky, a second crown burns with the last gold of sunset.',
    ['#262039', '#735486', '#c6b7dd', '#f8bd63'],
  ],
  Gothic: [
    1,
    'A rose in full bloom, a sun in eclipse. Two portraits in crimson velvet, dark lace and polished silver.',
    ['#23101f', '#69162c', '#c82f46', '#edb698'],
  ],
  Nature: [
    2,
    'From the deep green of the forest canopy to the first frost, two queens wear the changing seasons.',
    ['#0d3029', '#509072', '#9bcfee', '#e1eaf9'],
  ],
  Myth: [
    3,
    'A fox spirit steps into the lantern light. Beyond the veil, a second figure waits beneath a violet sky.',
    ['#48183a', '#cb5678', '#f6bd7e', '#a585e9'],
  ],
}

export const volumes = themes.map((name, i) => {
  const [id, description, swatches] = details[name]
  const works = artworks.filter((a) => a.theme === name)
  const cover = works.find((a) => a.id === id) || works[0]
  const palette = new Set(works.flatMap((a) => a.palette))
  const score = (item: typeof cover) =>
    item.palette.filter((c) => palette.has(c)).length * 2 +
    Number(works.some((w) => w.light === item.light))
  const related = artworks
    .filter((a) => a.theme !== name)
    .sort((a, b) => score(b) - score(a))
    .slice(0, 4)
  const keywords = [name, description, ...palette, ...works.map((a) => a.name)]
    .join(' ')
    .toLowerCase()
  return {
    name,
    cover,
    description,
    swatches,
    works,
    related,
    keywords,
    number: String(i + 1).padStart(2, '0'),
  }
})
export type Volume = (typeof volumes)[number]
export function searchVolumes(term: string) {
  return volumes.filter((v) =>
    term
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .every((word) => v.keywords.includes(word)),
  )
}
