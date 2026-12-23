import { computed } from 'vue'
import { usePreferredReducedMotion } from '@vueuse/core'

// A shareable accessibility preview can only reduce the system setting.
export const previewReduced = new URLSearchParams(location.search).get('motion') === 'reduce'
if (previewReduced) document.documentElement.dataset.motion = 'reduce'

export function useReducedMotion() {
  const preferred = usePreferredReducedMotion()
  return computed(() => previewReduced || preferred.value === 'reduce')
}
