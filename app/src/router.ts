import {
  createRouter,
  createWebHashHistory,
  createWebHistory,
  type Router,
  type RouterHistory,
  type RouteLocationNormalized,
} from 'vue-router'
import { nextTick, ref } from 'vue'
import { works, collections, deck, refreshDeck, artOrder, byId } from './moonlight/catalog'
import { choices, sourceOrder, filterLibrary, readFilters } from './moonlight/browse'
import { libraryIds, known } from './moonlight/library'
import { bindRouter, cancelOriginal } from './moonlight/actions'
import { picked, exposure, visit } from './moonlight/state'
import { enabled as desktopEnabled, refreshDesktop } from './moonlight/desktop/channel'
import { avatarEnabled, avatarAvailable, consumeArtworkEntry } from './moonlight/avatarNavigation'
import { cleanUrls } from './publicLinks'
import Home from './moonlight/Home.vue'
import Missing from './moonlight/Missing.vue'

const find = (slug: unknown) => works.find((w) => w.slug === slug)
const collection = (slug: unknown) => collections.find((c) => c.slug === String(slug).toLowerCase())
export function unavailable(to: RouteLocationNormalized) {
  if (to.name === 'avatar' && !avatarAvailable()) return true
  if (to.name === 'collection') return !collection(to.params.slug)
  return (
    (to.name === 'work' || to.name === 'preview' || to.name === 'avatar') && !find(to.params.slug)
  )
}

export const interrupted = ref('')
export function resumePage(router: Router) {
  if (!interrupted.value) return
  // The public document keeps Preview in history.state and preserves its URL.
  router.options.history.push(interrupted.value)
  location.reload()
}

function galleryHistory() {
  const fromArtwork = avatarEnabled && consumeArtworkEntry()
  const history = cleanUrls ? createWebHistory('/') : createWebHashHistory()
  if (fromArtwork) history.replace(history.location, { avatarSource: 'work' })
  return history
}

export function createGalleryRouter(history: RouterHistory = galleryHistory()) {
  const focus = new Map<string, string>()
  let clicked = ''
  if (typeof document !== 'undefined') {
    window.addEventListener('beforeunload', () => {
      const point = { left: window.scrollX, top: window.scrollY }
      window.history.replaceState({ ...window.history.state, scroll: point, ndvY: point.top }, '')
    })
    document.addEventListener(
      'click',
      (event) => {
        clicked =
          event.target instanceof Element
            ? event.target.closest('a,button,input,[tabindex]')?.id || ''
            : ''
      },
      true,
    )
  }
  const router = createRouter({
    history,
    routes: [
      ...(import.meta.env.DEV &&
      import.meta.env.NDV_ACCOUNT_SYNC &&
      typeof location !== 'undefined' &&
      location.hostname === '127.0.0.1'
        ? [
            {
              path: '/account',
              name: 'account',
              component: () => import('./account/views').then((m) => m.AccountPanel),
            },
          ]
        : []),
      { path: '/home', alias: '/', component: Home, name: 'home' },
      {
        path: '/gallery',
        alias: '/wallpapers',
        name: 'gallery',
        component: () => import('./moonlight/Gallery.vue'),
      },
      {
        path: '/desktop',
        name: 'desktop',
        component: desktopEnabled
          ? () => import('./moonlight/desktop/DesktopGallery.vue')
          : Missing,
      },
      {
        path: '/collections',
        name: 'collections',
        component: () => import('./moonlight/Collections.vue'),
      },
      {
        path: '/collections/:slug',
        name: 'collection',
        component: () => import('./moonlight/Collection.vue'),
        props: (r) => ({ collection: collection(r.params.slug) }),
      },
      {
        path: '/work/:slug',
        alias: '/wallpapers/:slug',
        name: 'work',
        component: () => import('./moonlight/Work.vue'),
        props: (r) => ({ work: find(r.params.slug) }),
      },
      {
        path: '/preview/:slug',
        name: 'preview',
        component: () => import('./moonlight/Preview.vue'),
        props: (r) => ({ work: find(r.params.slug) }),
      },
      ...(avatarEnabled
        ? [
            {
              path: '/avatar/:slug',
              name: 'avatar',
              component: () => import('./moonlight/avatar/AvatarStudio.vue'),
              props: (r: RouteLocationNormalized) => ({ work: find(r.params.slug) }),
            },
          ]
        : []),
      {
        path: '/saved',
        alias: '/favorites',
        name: 'saved',
        component: () => import('./moonlight/Saved.vue'),
      },
      { path: '/:pathMatch(.*)*', name: 'missing', component: Missing },
    ],
    async scrollBehavior(to, from, saved) {
      // Opening/closing a native dialog must preserve its trigger's focus.
      if (
        (to.name !== 'avatar' || from.query.preview === to.query.preview) &&
        from.path === to.path &&
        from.fullPath !== to.fullPath
      )
        return false
      if (to.name === 'desktop' && saved && desktopEnabled) await refreshDesktop(true)
      await nextTick()
      if (router.currentRoute.value !== to) return false
      let target: HTMLElement | null = null
      const stored = history.state?.avatarFocus
      const previous =
        focus.get(to.fullPath) || (avatarEnabled && typeof stored === 'string' && stored)
      if (saved && previous) target = document.getElementById(previous)
      if (!target && from.name && to.name === 'home' && saved)
        target = document.querySelector('[data-current=true]')
      if (
        !(to.name === 'preview' && from.name === 'preview') &&
        !document.querySelector('dialog[open]')
      ) {
        const node =
          (avatarEnabled && target) ||
          (to.name === 'gallery' &&
            to.hash === '#search' &&
            document.querySelector<HTMLElement>('[data-act=search]')) ||
          target ||
          (to.name === 'preview' &&
            document.querySelector<HTMLElement>('.editor [data-act="back"]')) ||
          document.getElementById('content')
        node?.focus({ preventScroll: true })
      }
      if (saved && target?.closest('.further article') && target.matches(':focus-visible')) {
        const box = target.getBoundingClientRect()
        const dock = document.querySelector<HTMLElement>('.mast .dock')
        const bottom = dock && getComputedStyle(dock).position === 'fixed' ? dock.offsetHeight : 0
        const available = innerHeight - bottom
        const y = window.scrollY + box.top
        const top = saved.top ?? 0
        if (y < top + 8 || y + box.height > top + available - 8)
          return { left: 0, top: Math.max(0, y - available * 0.62) }
      }
      return saved ?? { top: Number(history.state?.ndvY) || 0 }
    },
  })
  function restoreOrder(url: string, slug: string) {
    const parent = router.resolve(url)
    if (parent.name !== 'saved') {
      artOrder.value = sourceOrder(parent, slug)
      return
    }
    const query = parent.query
    const view = String(query.folder ?? query.view ?? '')
    const pool = [...new Set(libraryIds(view))].filter((id) => known.has(id)).map(byId)
    artOrder.value = filterLibrary(
      pool,
      String(query.q ?? ''),
      readFilters(view === 'downloads' ? {} : query, choices(pool)),
    ).map((w) => w.id)
  }
  function previewEntry(path: string, slug: string) {
    history.replace(path)
    history.push('/preview/' + encodeURIComponent(slug))
  }
  // Old shared URLs provide a filtered parent for Back, including on first visit.
  if (history.location) {
    const start = router.resolve(history.location)
    const art = start.query.art
    if (start.name !== 'avatar' && typeof art === 'string' && art) {
      const parent = router.resolve({
        path: start.path,
        query: { ...start.query, art: undefined },
      }).fullPath
      previewEntry(parent, art)
      restoreOrder(parent, art)
    }
  }
  router.onError((_error, to) => {
    interrupted.value = to.fullPath
  })
  let linked: { parent: string; slug: string } | undefined
  router.beforeEach((to, from) => {
    interrupted.value = ''
    const el = typeof document !== 'undefined' ? document.activeElement : null
    if (
      (from.path !== to.path ||
        from.name === 'avatar' ||
        (avatarEnabled && to.query.panel === 'full')) &&
      (clicked || (el?.id && el.id !== 'content'))
    ) {
      const id = clicked || el!.id
      focus.set(from.fullPath, id)
      if (
        avatarEnabled &&
        history.location === from.fullPath &&
        (to.name === 'work' || to.name === 'avatar' || to.name === 'preview')
      ) {
        history.replace(from.fullPath, { avatarFocus: id })
      }
    }
    clicked = ''
    if (focus.size > 100) focus.delete(focus.keys().next().value!)
    const query = to.query
    if (
      to.name === 'home' &&
      ['q', 'theme', 'palette', 'light', 'hair', 'sort'].some((k) => query[k])
    )
      return { path: '/gallery', query }
    if (to.name !== 'avatar' && typeof query.art === 'string' && query.art) {
      const parent = router.resolve({ path: to.path, query: { ...query, art: undefined } }).fullPath
      linked = { parent, slug: query.art }
      return { path: to.path, query: { ...query, art: undefined }, replace: true, force: true }
    }
  })
  router.afterEach((to, from, failure) => {
    if (failure) return
    if (from.path !== to.path) cancelOriginal()
    if (to.name === 'home' && from.name !== 'home') refreshDeck()
    if (linked?.parent === to.fullPath) {
      const { parent, slug } = linked
      linked = undefined
      restoreOrder(parent, slug)
      void nextTick(() => router.push('/preview/' + encodeURIComponent(slug)))
    }
    const w = to.name === 'work' || to.name === 'preview' ? find(to.params.slug) : undefined
    const c = to.name === 'collection' ? collection(to.params.slug) : undefined
    if (w) {
      const stored = history.state?.moonOrder
      if (Array.isArray(stored))
        artOrder.value = [
          ...new Set<number>(
            stored.filter((id): id is number => typeof id === 'number' && known.has(id)),
          ),
        ]
      else if (!from.name && typeof history.state?.back === 'string')
        restoreOrder(history.state.back, w.slug)
      visit(w.id)
      if (!artOrder.value.includes(w.id)) artOrder.value = works.map((x) => x.id)
      history.replace(to.fullPath, { moonOrder: [...artOrder.value] })
      if (
        artOrder.value.length === deck.length &&
        deck.every((work, i) => work.id === artOrder.value[i])
      ) {
        const i = deck.indexOf(w)
        if (i >= 0) picked.value = exposure.value = i
      }
    }
    if (to.name === 'home') exposure.value = picked.value
    const name = String(to.name)
    if (typeof document !== 'undefined')
      document.title =
        (w?.title ||
          c?.title ||
          (name === 'avatar' ? 'Avatar Studio' : name[0].toUpperCase() + name.slice(1))) +
        ' · NeuroDreamsVerse'
  })
  bindRouter(router)
  return router
}
