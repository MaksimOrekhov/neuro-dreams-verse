import { computed, ref, shallowRef } from 'vue'
import type { loadDesktop } from '../../desktopCatalog'
import type { Artwork } from './collection'
import { snapshot } from '../../snapshot'

// Same loopback-only boundary as the creator links regression fixture.
const regression = import.meta.env.MODE === 'regression' && location.hostname === '127.0.0.1'
// Keep the build flag literal so Vite removes the optional route and API chunk from Pages.
export const enabled = regression
  ? new URLSearchParams(location.search).get('desktop') === 'true'
  : import.meta.env.VITE_DESKTOP_WALLPAPERS === 'true'
export const previewMode =
  enabled &&
  import.meta.env.MODE === 'production' &&
  import.meta.env.VITE_DESKTOP_SOURCE === 'preview'
export const previews = shallowRef<Artwork[]>([])
const dynamic = regression || import.meta.env.DEV || import.meta.env.MODE === 'origin'
const advertised =
  enabled && typeof document !== 'undefined' && !!document.querySelector('meta[name="ndv-desktop"]')
export const desktop = shallowRef<Awaited<ReturnType<typeof loadDesktop>>>()
export const status = ref<'idle' | 'loading' | 'ready' | 'empty' | 'error'>('idle')
export const available = computed(
  () =>
    previewMode ||
    (enabled &&
      (desktop.value
        ? desktop.value.snapshot.editions.length > 0
        : advertised && status.value !== 'empty')),
)
export const lighting = ref<Record<string, string>>({})
let pending: Promise<void> | undefined

// Static Home has a build-time presence bit, not a catalog request. Live API
// installations discover availability from validated metadata only.
export function refreshDesktop(explicit = false) {
  if (previewMode) {
    if (!explicit || previews.value.length) return
    if (pending) return pending
    status.value = 'loading'
    pending = import('./previewSet')
      .then(({ samples }) => {
        previews.value = samples
        status.value = 'ready'
      })
      .catch(() => {
        status.value = 'error'
      })
      .finally(() => {
        pending = undefined
      })
    return pending
  }
  if (!enabled || (!dynamic && !advertised)) {
    status.value = 'empty'
    return
  }
  if (!explicit && !dynamic) return
  if (pending) return pending
  status.value = 'loading'
  pending = read().finally(() => {
    pending = undefined
  })
  return pending
}
async function read() {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 12000)
  let missing = false
  try {
    const { loadDesktop } = await import('../../desktopCatalog')
    const result = await loadDesktop({
      enabled,
      mode: snapshot.value.mode,
      base: document.baseURI,
      signal: controller.signal,
      request: async (url, init) => {
        const response = await fetch(url, init)
        missing = response.status === 404
        return response
      },
    })
    if (missing) {
      desktop.value = undefined
      status.value = 'empty'
      return
    }
    desktop.value = result
    status.value = result?.snapshot.editions.length ? 'ready' : 'empty'
  } catch {
    desktop.value = undefined
    status.value = missing ? 'empty' : 'error'
  } finally {
    clearTimeout(timeout)
  }
}
export const searchRequest = ref(0)
