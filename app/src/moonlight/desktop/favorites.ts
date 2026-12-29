import { computed, shallowRef, watch } from 'vue'
import { useEventListener } from '@vueuse/core'
import { library, read, write } from '../library'
import { announce } from '../state'
import { previewMode } from './channel'

// Keep temporary preview identities out of mobile IDs and account commands.
// Desktop favorites stay on this device until the mixed library is available.
const key = computed(() => {
  const account = library.viewer
  const owner = !account || account.guestMode ? 'guest' : account.sync?.owner
  return owner ? 'desktop.' + (previewMode ? 'samples.' : 'works.') + owner : ''
})
const slugs = shallowRef<string[]>([])
function load() {
  const value = key.value ? read<unknown[]>(key.value, []) : []
  slugs.value = [
    ...new Set(value.filter((s): s is string => typeof s === 'string' && /^[a-z0-9-]+$/.test(s))),
  ]
}
watch(key, load, { immediate: true })

export function useDesktopFavorites() {
  useEventListener('storage', (event) => {
    if (!event.key || event.key === 'ndv.preferences.' + key.value) load()
  })
  function toggle(slug: string) {
    const scope = key.value
    if (!scope) return
    const before = slugs.value
    const saved = before.includes(slug)
    const after = saved ? before.filter((s) => s !== slug) : [slug, ...before]
    function commit(value: string[]) {
      slugs.value = value
      write(scope, value)
    }
    commit(after)
    announce(saved ? 'Removed from Saved' : 'Saved on this device', () => {
      if (key.value !== scope || slugs.value !== after) return announce('Newer changes kept')
      commit(before)
      announce('Undo applied')
    })
  }
  return { slugs, toggle, canSave: computed(() => !!key.value) }
}
