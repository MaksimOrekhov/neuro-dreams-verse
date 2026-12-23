import { catalog } from './catalog.ts'

export function buildVolumes({ releases, artworks, byId }: typeof catalog) {
  return releases.map((release) => {
    const { title: name, description, swatches } = release
    const works = release.members.map((id) => byId.get(id)!)
    const cover = byId.get(release.cover)!
    const palette = new Set(works.flatMap((a) => a.palette))
    const score = (item: typeof cover) =>
      item.palette.filter((c) => palette.has(c)).length * 2 +
      Number(works.some((w) => w.light === item.light))
    const related = artworks
      .filter((a) => !works.includes(a))
      .sort((a, b) => score(b) - score(a) || a.id - b.id)
      .slice(0, 4)
    const keywords = [
      name,
      release.theme,
      description,
      ...palette,
      ...works.flatMap((a) => [a.name, ...a.tags]),
    ]
      .join(' ')
      .toLowerCase()
    return {
      ...release,
      name,
      cover,
      description,
      swatches,
      works,
      related,
      keywords,
      number: String(release.number).padStart(2, '0'),
    }
  })
}
export const volumes = buildVolumes(catalog)
export const featuredVolumes = catalog.featuredIds.map((id) => volumes.find((v) => v.id === id)!)
export type Volume = (typeof volumes)[number]
export function searchVolumes(term: string, source = volumes) {
  return source.filter((v) =>
    term
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .every((word) => v.keywords.includes(word)),
  )
}
