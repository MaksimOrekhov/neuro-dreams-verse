import { computed, nextTick, shallowReactive } from 'vue'
import { useRoute } from 'vue-router'

// Keep just the page lengths, never past lists or image nodes. A filter
// sheet in browser history belongs to the same list as the page underneath.
const lengths = shallowReactive(new Map<string, number>())

export function useBrowsePage<T extends { id: string | number }>(
  items: () => T[],
  batch: number,
  prefix: string,
) {
  const route = useRoute()
  const key = computed(() => {
    const filters = { ...route.query }
    delete filters.panel
    if (route.name === 'desktop') delete filters.view
    const list = items()
    return JSON.stringify([prefix, route.path, filters, list[0]?.id, list.length])
  })
  const limit = computed(() => lengths.get(key.value) ?? batch)
  const page = computed(() => items().slice(0, limit.value))

  async function showMore() {
    const first = items()[limit.value]
    if (!first) return
    if (!lengths.has(key.value) && lengths.size >= 24) lengths.delete(lengths.keys().next().value!)
    lengths.set(key.value, limit.value + batch)
    await nextTick()
    document.getElementById(prefix + first.id)?.focus()
  }
  return { limit, page, showMore }
}
