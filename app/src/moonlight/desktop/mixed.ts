import { computed, watch, type ComputedRef } from 'vue'
import { type Work } from '../catalog'
import { type Searchable } from '../browse'
import { type Folder } from '../library'
import { desktop, refreshDesktop } from './channel'
import { collection, type Artwork } from './collection'
import { savedOrder, handle, useDesktopFavorites } from './favorites'

export type SavedWork = Work | (Searchable & { wide: Artwork })
export function isMobile(item: SavedWork): item is Work {
  return !('wide' in item)
}

export function useMixedWorks(
  mobile: ComputedRef<Work[]>,
  folder: ComputedRef<Folder | undefined>,
  browsing: ComputedRef<boolean>,
) {
  const { slugs } = useDesktopFavorites()
  watch(
    () => browsing.value && slugs.value.length > 0,
    (has) => {
      if (has && !desktop.value) void refreshDesktop(true)
    },
    { immediate: true },
  )
  const index = computed(() => {
    const list = desktop.value ? collection(desktop.value) : []
    return new Map(list.map((work) => [handle(work), work]))
  })
  const pool = computed<SavedWork[]>(() => {
    if (!browsing.value || !index.value.size) return mobile.value
    const members = folder.value && new Set(folder.value.ids)
    const portraits = new Map(mobile.value.map((w) => [w.id, w]))
    return savedOrder.value.flatMap<SavedWork>((id) => {
      if (members && !members.has(id)) return []
      const wide = index.value.get(id)
      if (!wide) return portraits.get(id) ?? []
      return {
        id,
        wide,
        title: wide.title,
        name: wide.title,
        tags: [wide.text],
        theme: wide.theme,
        themes: [wide.theme, ...wide.topics],
        palette: wide.colors,
        light: '',
        hair: '',
        publishedAt: '',
      }
    })
  })
  return { pool, index }
}
