import { createApp } from 'vue'
import { avatarEnabled } from './moonlight/avatarNavigation'
import { createGalleryRouter } from './router'
import './moonlight/global.css'
import './moonlight/tokens.css'
import './moonlight/app.css'
import './moonlight/motion.css'
import App from './moonlight/App.vue'
import { pinia } from './moonlight/library'
import { installMotion } from './moonlight/motion'
import editions from './content/published.json'
import type { Edition } from './content/live'
import { catalogChannels } from './content/channels'

import { useLibraryStore } from './stores/library'
import {
  publication,
  prepare,
  snapshot,
  retry,
  refreshing,
  degraded,
  mediaPending,
  epoch,
  mediaEventsKey,
} from './snapshot'
const app = createApp(App)
async function boot() {
  if (
    (import.meta.env.DEV && import.meta.env.VITE_CATALOG_MODE === 'api') ||
    (import.meta.env.MODE === 'origin' && import.meta.env.VITE_CATALOG_MODE === 'migration')
  ) {
    const host = document.getElementById('app')!
    const loading = document.createElement('main')
    loading.className = 'catalog-loading'
    loading.setAttribute('role', 'status')
    loading.textContent = 'Loading the gallery…'
    host.append(loading)
    const { apiProvider } = await import('./apiCatalog')
    const provider = apiProvider(
      location.origin + '/api/v1/catalog/' + import.meta.env.VITE_CATALOG_SOURCE,
    )
    // Only connected elements with the original failing URL are eligible.
    function failedImages() {
      return Array.from(host.querySelectorAll<HTMLImageElement>('img[data-failed-src]')).filter(
        (image) => image.dataset.failedSrc === image.getAttribute('src'),
      )
    }
    function releaseImage(image: HTMLImageElement) {
      if (!image.dataset.failedSrc) return
      delete image.dataset.failedSrc
      if (mediaPending.value) mediaPending.value = failedImages().length > 0
    }
    async function refresh() {
      if (refreshing.value) return
      const generation = epoch.value
      await provider.refresh(() => {
        const images = generation === epoch.value ? failedImages() : []
        mediaPending.value = images.length > 0
        for (const image of images) {
          // WebKit can ignore assigning the same failed URL without first removing it.
          image.removeAttribute('src')
          image.loading = 'eager'
          image.src = image.dataset.failedSrc!
        }
      })
    }
    retry.value = refresh
    await refresh()
    function mediaEvent(event: Event) {
      const image = event.target
      if (
        image instanceof HTMLImageElement &&
        image.isConnected &&
        image.getAttribute('src')?.startsWith('/media/v1/')
      ) {
        const url = image.getAttribute('src')!
        if (event.type === 'load') {
          image.style.removeProperty('visibility')
          provider.available(url)
          releaseImage(image)
        } else {
          image.style.visibility = 'hidden'
          image.dataset.failedSrc = url
          provider.unavailable(url, new Set(failedImages().map((img) => img.dataset.failedSrc!)))
        }
      }
    }
    app.provide(mediaEventsKey, {
      onLoad: mediaEvent,
      onError: mediaEvent,
      onVnodeBeforeUnmount({ el }) {
        if (el instanceof HTMLImageElement) releaseImage(el)
      },
    })
    window.addEventListener('focus', refresh)
    window.addEventListener('online', refresh)
    app.onUnmount(() => {
      provider.dispose()
      window.removeEventListener('focus', refresh)
      window.removeEventListener('online', refresh)
    })
  } else if (import.meta.env.MODE !== 'regression' || avatarEnabled) {
    publication.value = prepare(catalogChannels(editions as Edition[]).mobile, 'static')
  }
  const timing = snapshot.value.timing
  app.use(pinia)
  const store = useLibraryStore(pinia)
  if (
    import.meta.env.DEV &&
    import.meta.env.NDV_ACCOUNT_SYNC &&
    location.hostname === '127.0.0.1'
  ) {
    const { account } = await import('./account/session')
    store.enable(account)
    app.onUnmount(() => store.$dispose())
  }
  const start = performance.now()
  const router = createGalleryRouter()
  installMotion(router)
  app.use(router)
  await router.isReady()
  const routes = performance.now() - start
  app.mount('#app')
  if (import.meta.env.DEV)
    performance.mark('gallery-mounted', { detail: { ...timing, routes, degraded: degraded.value } })
}
void boot().catch(() => {
  const section = document.createElement('main')
  section.className = 'boot'
  section.setAttribute('role', 'alert')
  const title = document.createElement('h1')
  title.textContent = 'The gallery couldn’t load.'
  const retry = document.createElement('button')
  retry.textContent = 'Try again'
  retry.onclick = () => location.reload()
  section.append(title, retry)
  document.getElementById('app')!.replaceChildren(section)
})
