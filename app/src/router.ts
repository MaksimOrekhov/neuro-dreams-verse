import { createRouter, createWebHashHistory, type RouterHistory } from 'vue-router'
import { snapshot, degraded } from './snapshot'
import { restoreFocus } from './composables/position'
import Home from './pages/Home.vue'

export function createGalleryRouter(history: RouterHistory = createWebHashHistory()) {
  const router = createRouter({
    history,
    routes: [
      { path: '/home', alias: '/', name: 'Home', component: Home },
      {
        path: '/wallpapers',
        name: 'Wallpapers',
        component: () => import('./pages/Wallpapers.vue'),
      },
      {
        path: '/collections',
        name: 'Collections',
        component: () => import('./pages/Collections.vue'),
      },
      {
        path: '/collections/:collection',
        name: 'CollectionDetails',
        component: () => import('./pages/CollectionDetails.vue'),
      },

      { path: '/favorites', name: 'Favorites', component: () => import('./pages/Favorites.vue') },
      { path: '/:unknown(.*)*', redirect: '/home' },
    ],
    async scrollBehavior(to, from, saved) {
      // Wait for the first mount and for lazy route components to lay out.
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      if (router.currentRoute.value !== to) return false
      if (!to.query.art && (saved || from.query.art)) {
        const previous = snapshot.value.artworks.find((item) => item.slug === from.query.art)
        restoreFocus(previous)
      }
      return saved ?? { top: Number(window.history.state?.ndvY) || 0 }
    },
  })

  router.beforeEach((to) => {
    if (
      to.name === 'CollectionDetails' &&
      !degraded.value &&
      !snapshot.value.releases.some((r) => r.slug === String(to.params.collection).toLowerCase())
    )
      return '/collections'
  })
  // Give an external preview link a parent entry exactly once, even on refresh.
  if (history.location && !history.state.ndvModal) {
    const route = router.resolve(history.location)
    if (
      (degraded.value && typeof route.query.art === 'string') ||
      snapshot.value.artworks.some((item) => item.slug === route.query.art)
    ) {
      const parent = router.resolve({ path: route.path, query: { ...route.query, art: undefined } })
      history.replace(parent.fullPath)
      history.push(route.fullPath, { ndvModal: true })
    }
  }
  return router
}
