import { computed, ref, shallowRef } from 'vue'
import { buildCatalog } from './catalog.ts'
import { buildVolumes } from './collections.ts'
import { live } from './content/live.ts'
import type { Manifest, UrlMode } from './content/schema.ts'

export function prepare(data: Manifest, mode: UrlMode) {
  const start = performance.now()
  const catalog = buildCatalog(data, mode)
  const built = performance.now()
  const volumes = buildVolumes(catalog)
  const featuredVolumes = catalog.featuredIds.map((id) => volumes.find((v) => v.id === id)!)
  return {
    ...catalog,
    volumes,
    featuredVolumes,
    mode,
    timing: { catalog: built - start, volumes: performance.now() - built },
  }
}
export type Snapshot = ReturnType<typeof prepare>
export const staticProvider = () => prepare(live, 'static')
export const publication = shallowRef<Snapshot>()
export const snapshot = computed(() => publication.value ?? staticProvider())
export const degraded = ref(false)
export const refreshing = ref(false)
export const epoch = ref(0)
export const retry = shallowRef<() => Promise<void>>()
