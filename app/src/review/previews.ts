import { computed, onBeforeUnmount, onMounted, shallowReactive } from 'vue'
import { loadVariant } from '../export'
import type { Variant, Work } from '../content/schema'
import type { Crop } from './CropFrame.vue'

type State = 'pending' | 'loading' | 'ready' | 'error'
export type Preview = {
  crop: Crop
  state: State
  image?: HTMLImageElement
  attempt: number
}

export function usePreviews(works: Work[], frames: { id: number; crops: Crop[] }[]) {
  // One owner per work and aspect ratio, independent of display mode and zoom.
  const groups = frames.map(({ crops }) =>
    crops.map((crop) => shallowReactive<Preview>({ crop, state: 'pending', attempt: 0 })),
  )
  const all = groups.flat()
  const ready = computed(() => all.filter((p) => p.state === 'ready').length)
  const errors = computed(() =>
    groups.map((group) => group.filter((p) => p.state === 'error').length),
  )
  const failed = computed(() => errors.value.reduce((sum, n) => sum + n, 0))
  const retrying = computed(() => all.some((p) => p.attempt > 1 && p.state === 'loading'))
  const sources = new Map<string, { file: Variant; targets: Preview[] }>()
  works.forEach((work, i) => {
    const file = work.variants.download
    const source = sources.get(file.url) ?? { file, targets: [] }
    source.targets.push(...groups[i])
    sources.set(file.url, source)
  })
  const active = new Set<AbortController>()
  async function load(file: Variant, targets: Preview[]) {
    const controller = new AbortController()
    active.add(controller)
    const fail = () => {
      for (const p of targets) p.state = 'error'
    }
    // A stalled decoder can finish even after abort. Retire this attempt first.
    const timer = setTimeout(() => {
      if (active.delete(controller)) {
        controller.abort()
        fail()
      }
    }, 30000)
    try {
      const image = await loadVariant(file, controller.signal)
      if (active.has(controller)) for (const p of targets) p.image = image
    } catch {
      if (active.has(controller)) fail()
    } finally {
      clearTimeout(timer)
      active.delete(controller)
    }
  }
  function start(state: 'pending' | 'error') {
    for (const { file, targets } of sources.values()) {
      const selected = targets.filter((p) => p.state === state)
      for (const p of selected) {
        p.attempt++
        p.state = 'loading'
      }
      // Canvas-only failures can reuse the verified, decoded source.
      const missing = selected.filter((p) => !p.image)
      if (missing.length) void load(file, missing)
    }
  }
  onMounted(() => start('pending'))
  onBeforeUnmount(() => {
    for (const controller of active) controller.abort()
    active.clear()
  })
  return {
    groups,
    ready,
    errors,
    failed,
    count: all.length,
    retrying,
    retry: () => {
      if (!retrying.value) start('error')
    },
  }
}
