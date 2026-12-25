import { defineStore } from 'pinia'
import { onScopeDispose, shallowRef } from 'vue'
import { snapshot } from '../snapshot.ts'
import { record, type RequestEntry } from '../library.ts'
import { useLibraryActions, type FolderEdit } from '../libraryActions.ts'
import { useLibraryStorage, type StorageAccess } from '../storage.ts'

const titleFor = (id: number) => snapshot.value.byId.get(id)?.name ?? 'Wallpaper'

export function defineLibraryStore(access?: () => StorageAccess) {
  return defineStore('library', () => {
    const data = useLibraryStorage(access)
    const { saved, collections, recent, requests, load } = data
    const actions = useLibraryActions(data)
    const notice = shallowRef<{ title: string; added: boolean | null }>()
    let revert: (() => void) | undefined

    function sync(event: StorageEvent) {
      // Token writes precede the library write. Undo reads them on demand.
      if (event.key === null || (event.key.startsWith('ndv.') && event.key !== 'ndv.undo.v1'))
        load()
    }
    if (typeof window !== 'undefined' && !access) {
      window.addEventListener('storage', sync)
      onScopeDispose(() => window.removeEventListener('storage', sync))
    }

    function announce(title: string, added: boolean | null, rollback: () => void) {
      revert = rollback
      notice.value = { title, added }
    }

    function undo() {
      const rollback = revert
      revert = undefined
      rollback?.()
    }

    function remove(items: number[]) {
      const title = items.length === 1 ? titleFor(items[0]) : items.length + ' wallpapers'
      announce(title, false, actions.remove(items))
    }

    function toggle(id: number) {
      if (saved.value.includes(id)) return remove([id])
      announce(titleFor(id), true, actions.save(id))
    }

    function edit(change: FolderEdit, message: string) {
      const rollback = actions.edit(change)
      if (rollback) announce(message, null, rollback)
    }

    function bookmark(name: string) {
      collections.value = collections.value.includes(name)
        ? collections.value.filter((item) => item !== name)
        : [...collections.value, name]
    }

    function visit(id: number) {
      recent.value = [id, ...recent.value.filter((item) => item !== id)].slice(0, 8)
    }

    function request(
      id: number,
      format: RequestEntry['format'],
      size: { width: number; height: number },
    ) {
      requests.value = record(requests.value, id, format, size)
    }

    function clearHistory(scope: 'recent' | 'downloads') {
      announce(
        scope === 'recent' ? 'Recent views cleared' : 'History cleared',
        null,
        actions.clearHistory(scope, (id) => snapshot.value.byId.has(id)),
      )
    }

    return {
      saved,
      folders: data.folders,
      bookmarks: collections,
      recent,
      requests,
      dense: data.dense,
      compact: data.compact,
      temporary: data.temporary,
      recovered: data.recovered,
      notice,
      undo,
      toggle,
      remove,
      edit,
      bookmark,
      visit,
      request,
      clearHistory,
      load,
    }
  })
}

export const useLibraryStore = defineLibraryStore()
