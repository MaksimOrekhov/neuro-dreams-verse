import { computed, ref, watch } from 'vue'
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'

// Keep ndv.dense in the production store, including cross-tab updates.
export { dense as compact } from './library'

export function useSearch() {
  const route = useRoute()
  const router = useRouter()
  const phrase = computed(() => (typeof route.query.q === 'string' ? route.query.q : ''))
  const search = ref(phrase.value)
  watch(phrase, (q) => {
    search.value = q
  })

  function update(patch: LocationQueryRaw, replace = false) {
    const location = { path: route.path, query: { ...route.query, ...patch } }
    return replace ? router.replace(location) : router.push(location)
  }
  function change(q: string) {
    search.value = q
    void update({ q: q || undefined }, Boolean(phrase.value))
  }
  return { search, change, update }
}
