import { snapshot } from './snapshot'
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { slug, themes, type Wallpaper } from './catalog'
import { encodeCriteria, readCriteria, type Criteria } from './filters'
import { rememberPosition } from './composables/position'

export function useNavigation() {
  const route = useRoute()
  const router = useRouter()
  const page = computed(() =>
    route.name === 'CollectionDetails' ? 'Collections' : String(route.name),
  )
  const collection = computed(
    () =>
      snapshot.value.releases.find((r) => r.slug === String(route.params.collection).toLowerCase())
        ?.id ?? '',
  )
  const params = computed(() => {
    const args = new URLSearchParams()
    for (const [key, value] of Object.entries(route.query)) {
      const first = Array.isArray(value) ? value[0] : value
      if (first) args.set(key, first)
    }
    return args
  })
  const scope = computed(() => (page.value === 'Favorites' ? (params.value.get('view') ?? '') : ''))
  const filter = computed(
    () =>
      snapshot.value.releases.find((r) => r.id === collection.value)?.theme ||
      themes.find((t) => slug(t) === params.value.get('theme')) ||
      'All',
  )
  const criteria = computed(() => readCriteria(params.value))
  const selected = computed(() =>
    snapshot.value.artworks.find((item) => item.slug === params.value.get('art')),
  )

  function navigate(name: string, tag = 'All') {
    const detail = name === 'Collections' && tag !== 'All'
    const path =
      '/' +
      slug(name) +
      (detail ? '/' + snapshot.value.releases.find((r) => r.id === tag)?.slug : '')
    const target = { path, query: !detail && tag !== 'All' ? { theme: slug(tag) } : {} }
    if (router.resolve(target).fullPath === route.fullPath) return window.scrollTo(0, 0)
    rememberPosition()
    return router.push(target)
  }

  const query = computed({
    get: () => params.value.get('q') ?? '',
    set: (value: string) => {
      const target = {
        path: route.path,
        query: { ...route.query, q: value || undefined },
        state: { ndvY: 0 },
      }
      if (query.value) void router.replace(target)
      else void router.push(target)
    },
  })

  function apply(tag: string, options: Criteria, clearQuery = false) {
    const args = new URLSearchParams()
    if (!collection.value && tag !== 'All') args.set('theme', slug(tag))
    if (scope.value) args.set('view', scope.value)
    encodeCriteria(args, options)
    if (!clearQuery && query.value) args.set('q', query.value)
    return router.push({
      path: route.path,
      query: Object.fromEntries(args),
      state: { ndvY: window.scrollY },
    })
  }

  function open(art: Wallpaper) {
    const target = { path: route.path, query: { ...route.query, art: art.slug } }
    if (selected.value) return router.replace(target)
    rememberPosition()
    return router.push({ ...target, state: { ndvModal: true, ndvY: window.scrollY } })
  }

  function close() {
    if (selected.value) router.back()
  }

  function switchScope(view: string) {
    return router.push({ name: 'Favorites', query: { view: view || undefined } })
  }

  return {
    scope,
    switchScope,
    criteria,
    apply,
    page,
    selected,
    collection,
    query,
    filter,
    navigate,
    open,
    close,
  }
}
