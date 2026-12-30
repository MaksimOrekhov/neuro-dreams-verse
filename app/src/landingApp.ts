import { createSSRApp } from 'vue'
import {
  createMemoryHistory,
  createRouter,
  createWebHistory,
  type HistoryState,
  type RouterHistory,
} from 'vue-router'
import LandingPage from './pages/LandingPage.vue'
import { catalogChannels } from './content/channels'
import type { Edition } from './content/live'
import entries from './content/published.json'
import { publication, prepare } from './snapshot'
import { cleanUrls, collectionPath, wallpaperPath } from './publicLinks'
import { artOrder, byId, works } from './moonlight/catalog'
import { workLink } from './moonlight/art'
import { collectionLink } from './moonlight/browse'
import { pinia } from './moonlight/library'
import { artworkAvatarHref, avatarEnabled } from './moonlight/avatarNavigation'
import { bindRouter, cancelOriginal } from './moonlight/actions'
import { visit } from './moonlight/state'
import { interrupted } from './router'
import Work from './moonlight/Work.vue'
import Collection from './moonlight/Collection.vue'

// Ordinary links leave the document, so every URL gets its own generated head.
// A copied Preview href also works in a new tab, via the gallery router.
function publicHref(view: string) {
  const match = view.match(/^\/(work|collections)\/([a-z0-9-]+)$/)
  if (match) return match[1] === 'work' ? wallpaperPath(match[2]) : collectionPath(match[2])
  return cleanUrls ? view : './#' + view
}

// Panels and Preview share the public URL. Keep router state in the browser's
// history entry, including the legacy preview key, never in the tracking query.
function documentHistory(entry: string, browser: RouterHistory): RouterHistory {
  function state(view: string, extra?: HistoryState) {
    const preview = view.match(/^\/preview\/([a-z0-9-]+)$/)?.[1]
    return {
      ...extra,
      view,
      preview,
      ...(preview ? { moonOrder: artOrder.value, back: entry } : {}),
    }
  }
  return {
    ...browser,
    createHref: publicHref,
    get state() {
      return browser.state
    },
    get location() {
      return currentView(browser.state, entry)
    },
    replace(view, data) {
      browser.replace(browser.location, state(view, data))
    },
    push(view, data) {
      browser.push(browser.location, state(view, data))
    },
    listen(callback) {
      return browser.listen((_to, from, info) =>
        callback(currentView(browser.state, entry), from, info),
      )
    },
  }
}
function currentView(state: HistoryState, entry: string) {
  if (state.preview && works.some((w) => w.slug === state.preview))
    return '/preview/' + state.preview
  return typeof state.view === 'string' && state.view.startsWith(entry + '?') ? state.view : entry
}

export function createPages(editions: Edition[] = entries as Edition[]) {
  const catalog = prepare(catalogChannels(editions).mobile, 'static')
  publication.value = catalog
  const volumes = new Map(catalog.releases.map((v) => [collectionPath(v.slug), v]))
  const items = new Map(catalog.artworks.map((w) => [wallpaperPath(w.slug), w]))
  const memberships = new Map<number, typeof catalog.releases>()
  for (const v of volumes.values())
    for (const id of v.members) {
      const list = memberships.get(id) ?? []
      list.push(v)
      memberships.set(id, list)
    }

  async function landing(path: string) {
    const item = items.get(path)
    const work = item && byId(item.id)
    const collection = volumes.get(path)
    if (!work && !collection) throw Error('Missing public page ' + path)
    const entry = work ? workLink(work) : collectionLink(collection!)
    const members = work ? memberships.get(work.id)! : [collection!]
    artOrder.value = [...new Set(members.flatMap((c) => c.members))]
    const browser = typeof window !== 'undefined'
    const history = browser
      ? documentHistory(entry, createWebHistory(new URL(document.baseURI).pathname))
      : createMemoryHistory()
    history.createHref = publicHref
    const resume = history.location
    const order = history.state.moonOrder
    let focus = ''
    const router = createRouter({
      history,
      routes: [
        { path: '/work/:slug', name: 'work', component: Work, props: { work } },
        {
          path: '/collections/:slug',
          name: 'collection',
          component: Collection,
          props: { collection },
        },
        {
          path: '/preview/:slug',
          name: 'preview',
          component: () => import('./moonlight/Preview.vue'),
          props: (route) => ({ work: works.find((w) => w.slug === route.params.slug) }),
        },
        { path: '/:pathMatch(.*)*', component: Work },
      ],
      scrollBehavior(to, from, position) {
        if (!from.name || from.path === to.path) return false
        if (to.name === 'preview') {
          if (from.name !== 'preview')
            document
              .querySelector<HTMLElement>('.editor [data-act="back"]')
              ?.focus({ preventScroll: true })
          return { top: 0 }
        }
        document.getElementById(focus || 'work-preview')?.focus({ preventScroll: true })
        return position || { top: 0 }
      },
    })
    if (browser) {
      bindRouter(router)
      router.onError((_error, to) => {
        interrupted.value = to.fullPath
      })
      router.beforeEach((to, from) => {
        interrupted.value = ''
        if (to.path !== entry && to.name !== 'preview') {
          const href = publicHref(to.fullPath)
          window.location.assign(
            avatarEnabled && work && to.fullPath === '/avatar/' + work.slug
              ? artworkAvatarHref(href)
              : href,
          )
          return false
        }
        if (to.name === 'preview' && from.name !== 'preview') {
          focus = document.activeElement?.id || ''
        }
      })
      router.afterEach((to, from, failure) => {
        if (failure || from.path === to.path) return
        cancelOriginal()
        if (to.name === 'preview') {
          const selected = works.find((w) => w.slug === to.params.slug)
          if (selected) visit(selected.id)
        }
      })
    }
    await router.replace(entry)
    if (resume.startsWith('/preview/') && Array.isArray(order)) {
      artOrder.value = order.filter(
        (id): id is number => typeof id === 'number' && catalog.byId.has(id),
      )
    }
    return createSSRApp(LandingPage, { resume }).use(pinia).use(router)
  }
  return { catalog, landing }
}
