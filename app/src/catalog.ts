import { live as manifest } from './content/live.ts'
import { validateManifest, type Manifest, type UrlMode } from './content/schema.ts'
export { themes, type Theme } from './content/schema.ts'
export const slug = (name: string) => name.toLowerCase().replaceAll(' ', '-')

export function buildCatalog(data: Manifest, mode: UrlMode = 'static') {
  validateManifest(data, mode)
  const artworks = data.works.map((work) => {
    const { width, height } = work.variants.download
    return { ...work, name: work.title, src: work.variants.preview.url, size: { width, height } }
  })
  const byId = new Map(artworks.map((w) => [w.id, w]))
  const releases = [...data.releases].sort(
    (a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.number - b.number,
  )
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
export const catalog = buildCatalog(manifest)
export const { artworks, releases, featured, latest, byId } = catalog
export type Wallpaper = (typeof artworks)[number]
