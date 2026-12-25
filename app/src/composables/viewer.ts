import { computed, shallowRef, watch } from 'vue'
import { snapshot } from '../snapshot'
import { type Wallpaper } from '../catalog'
import type { useGallery } from './gallery'

export function useViewer(gallery: ReturnType<typeof useGallery>) {
  const { page, selected, home, visible, volume, library } = gallery
  const order = shallowRef<Wallpaper[]>([])
  // A visit or favorite toggle must not reorder the open viewer.
  watch(
    selected,
    (item, previous) => {
      if (!item) return
      if (page.value === 'Favorites')
        order.value = previous
          ? order.value.flatMap((w) => snapshot.value.byId.get(w.id) ?? [])
          : [...visible.value]
      if (previous?.id === item.id) return
      library.visit(item.id)
    },
    { immediate: true },
  )

  return computed(() => {
    if (page.value === 'Favorites') return order.value
    if (home.value) return snapshot.value.homeOrder
    const related = volume.value?.related
    if (related?.some((item) => item.id === selected.value?.id)) return related
    return visible.value
  })
}
