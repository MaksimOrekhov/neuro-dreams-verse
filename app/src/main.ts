import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { createGalleryRouter } from './router'
import App from './App.vue'
import './theme.css'

import { useLibraryStore } from './stores/library'
import { snapshot, retry, refreshing, degraded } from './snapshot'
const app = createApp(App)
async function boot() {
  if (import.meta.env.DEV && import.meta.env.VITE_CATALOG_MODE === 'api') {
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
    retry.value = provider.refresh
    await provider.refresh()
    function refresh() {
      if (!refreshing.value) void provider.refresh()
    }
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
        } else {
          image.style.visibility = 'hidden'
          provider.unavailable(url)
        }
      }
    }
    window.addEventListener('error', mediaEvent, true)
    window.addEventListener('load', mediaEvent, true)
    window.addEventListener('focus', refresh)
    window.addEventListener('online', refresh)
    app.onUnmount(() => {
      provider.dispose()
      window.removeEventListener('error', mediaEvent, true)
      window.removeEventListener('load', mediaEvent, true)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('online', refresh)
    })
  }
  const timing = snapshot.value.timing
  const pinia = createPinia()
  app.use(pinia)
  useLibraryStore(pinia)
  const start = performance.now()
  const router = createGalleryRouter()
  app.use(router)
  await router.isReady()
  const routes = performance.now() - start
  app.mount('#app')
  if (import.meta.env.DEV)
    performance.mark('gallery-mounted', { detail: { ...timing, routes, degraded: degraded.value } })
}
void boot()
