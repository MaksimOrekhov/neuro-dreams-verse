import { computed, inject, provide, type InjectionKey } from 'vue'
import { snapshot } from '../snapshot'
import { searchVolumes } from '../collections'
import { results } from '../filters'
import { matchingRequests, scopedIds } from '../library'
import { useNavigation } from '../navigation'
import { useLibraryStore } from '../stores/library'

function createGallery() {
  const library = useLibraryStore()
  const nav = useNavigation()
  const { page, scope, collection, query, filter, criteria } = nav
  const term = computed(() => query.value.trim().toLowerCase())
  const home = computed(() => page.value === 'Home' && !term.value && filter.value === 'All')
  const volume = computed(() => snapshot.value.volumes.find((v) => v.id === collection.value))
  const matching = computed(() => searchVolumes(term.value, snapshot.value.volumes))
  const folder = computed(() => library.folders.find((f) => f.id === scope.value))
  const view = computed(
    () => folder.value?.id ?? (['recent', 'downloads'].includes(scope.value) ? scope.value : ''),
  )
  const ids = computed(() =>
    scopedIds(view.value, library.saved, library.recent, library.requests, library.folders),
  )
  const pool = computed(() => {
    const source =
      page.value === 'Favorites'
        ? ids.value.flatMap((id) => snapshot.value.byId.get(id) ?? [])
        : (volume.value?.works ?? snapshot.value.artworks)
    const words = term.value.split(/\s+/)
    return source.filter((item) => {
      const text = [item.name, ...item.tags, item.theme, item.light, item.hair, ...item.palette]
        .join(' ')
        .toLowerCase()
      return words.every((word) => text.includes(word))
    })
  })
  const visible = computed(() =>
    view.value === 'downloads'
      ? pool.value
      : results(
          pool.value,
          filter.value,
          criteria.value,
          page.value === 'Favorites' ? 'personal' : volume.value ? 'release' : 'catalog',
        ),
  )
  const log = computed(() => matchingRequests(library.requests, visible.value))
  const placeholder = computed(() => {
    if (page.value === 'Favorites') {
      const label =
        view.value === 'recent'
          ? 'recent views'
          : view.value === 'downloads'
            ? 'download requests'
            : 'favorites'
      return 'Search ' + (folder.value?.name || label) + '…'
    }
    if (volume.value) return 'Search in ' + volume.value.name + '…'
    return page.value === 'Collections' ? 'Search collections…' : 'Search wallpapers…'
  })
  return {
    ...nav,
    library,
    term,
    home,
    volume,
    matching,
    folder,
    view,
    ids,
    pool,
    visible,
    log,
    placeholder,
  }
}

type Gallery = ReturnType<typeof createGallery>
const key: InjectionKey<Gallery> = Symbol('gallery')

export function provideGallery() {
  const gallery = createGallery()
  provide(key, gallery)
  return gallery
}

export function useGallery() {
  const gallery = inject(key)
  if (!gallery) throw new Error('Missing gallery provider')
  return gallery
}
