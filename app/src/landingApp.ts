import { createSSRApp } from 'vue'
import { createPinia } from 'pinia'
import LandingPage from './pages/LandingPage.vue'
import { publicCatalog } from './content/publicCatalog'
import type { Edition } from './content/live'
import entries from './content/published.json' with { type: 'json' }
import { publication, prepare } from './snapshot'
import { collectionPath, wallpaperPath } from './publicLinks'

export function createPages(editions: Edition[] = entries as Edition[]) {
  const catalog = prepare(publicCatalog(editions), 'static')
  publication.value = catalog
  const volumes = new Map(catalog.volumes.map((v) => [collectionPath(v.slug), v]))
  const works = new Map(catalog.artworks.map((w) => [wallpaperPath(w.slug), w]))
  const memberships = new Map<number, typeof catalog.volumes>()
  for (const v of volumes.values())
    for (const w of v.works) {
      const list = memberships.get(w.id) ?? []
      list.push(v)
      memberships.set(w.id, list)
    }
  function landing(path: string) {
    const work = works.get(path)
    const parents = work ? memberships.get(work.id)! : [volumes.get(path)!]
    return createSSRApp(LandingPage, { path, work, parents }).use(createPinia())
  }
  return { catalog, landing }
}
