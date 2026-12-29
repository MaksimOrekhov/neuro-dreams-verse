import {
  canonicalTheme,
  validateManifest,
  type Manifest,
  type Release,
  type Topic,
  type UrlMode,
} from './content/schema.ts'
export { themes, type Theme } from './content/schema.ts'
export const slug = (name: string) => name.toLowerCase().replaceAll(' ', '-')

// Editorial corrections for the first six public editions. Leave the signed editions
// and previously imported snapshots intact. Explicit metadata always wins.
const originalEditions = new Map<string, [number, number, Topic[]]>([
  ['steel-flame-and-sunlight', [6, 10002, ['Fantasy', 'Warriors']]],
  ['in-the-round', [7, 10006, ['Fashion']]],
  ['silver-and-thorn', [8, 10010, ['Fantasy', 'Royalty']]],
  ['wings-and-whispers', [9, 10014, ['Fantasy', 'Nature']]],
  ['wild-kin', [10, 10018, ['Fantasy', 'Mythology']]],
  ['elven-hues', [11, 10022, ['Fantasy', 'Fashion']]],
])
function topics(release: Release): Topic[] {
  if (release.themes) return [...release.themes]
  const original = originalEditions.get(release.id)
  if (
    original &&
    release.slug === release.id &&
    release.number === original[0] &&
    release.theme === (release.number === 7 ? 'Celestial' : 'Myth') &&
    release.members.length === 4 &&
    release.members.every((id, i) => id === original[1] + i)
  )
    return [...original[2]]
  return [canonicalTheme(release.theme)]
}

export function buildCatalog(data: Manifest, mode: UrlMode = 'static') {
  validateManifest(data, mode)
  // A work can belong to more than one release. Index it once in source order.
  const membership = new Map<number, Set<Topic>>()
  const releases = data.releases
    .map((release) => {
      const themes = topics(release)
      for (const id of release.members) {
        let values = membership.get(id)
        if (!values) {
          values = new Set<Topic>()
          membership.set(id, values)
        }
        for (const value of themes) values.add(value)
      }
      return { ...release, theme: themes[0], themes }
    })
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.number - b.number)
  const artworks = data.works.map((work) => {
    const themes = Array.from(membership.get(work.id) ?? [canonicalTheme(work.theme)])
    const { width, height } = work.variants.download
    return {
      ...work,
      theme: themes[0],
      themes,
      name: work.title,
      src: work.variants.preview.url,
      size: { width, height },
    }
  })
  const byId = new Map(artworks.map((w) => [w.id, w]))
  const byRelease = new Map(releases.map((r) => [r.id, r]))
  const featured = data.home.featured.map((f) => ({
    ...byId.get(f.work)!,
    release: byRelease.get(f.release)!,
  }))
  const featuredIds = new Set(featured.map((item) => item.id))
  const chronological = [...artworks].sort(
    (a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.id - b.id,
  )
  const latest = chronological.slice(0, data.home.latestCount)
  const homeOrder = [...featured, ...chronological.filter((item) => !featuredIds.has(item.id))]
  return {
    artworks,
    byId,
    releases,
    featured,
    homeOrder,
    latest,
    featuredIds: data.home.collections,
  }
}
export type Catalog = ReturnType<typeof buildCatalog>
export type Wallpaper = Catalog['artworks'][number]
