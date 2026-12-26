import { defineStore } from 'pinia'
import type { Account, account } from '../account/session'
import type { Command } from '../account/model'
import { computed, onScopeDispose, shallowRef } from 'vue'
import { snapshot } from '../snapshot.ts'
import { record, type RequestEntry } from '../library.ts'
import { useLibraryActions, type FolderEdit } from '../libraryActions.ts'
import { useLibraryStorage, type StorageAccess } from '../storage.ts'

const titleFor = (id: number) => snapshot.value.byId.get(id)?.name ?? 'Wallpaper'

export function defineLibraryStore(access?: () => StorageAccess) {
  return defineStore('library', () => {
    const data = useLibraryStorage(access)
    const { collections, recent, requests, load } = data
    const viewer = shallowRef<Account>()
    const privateMode = computed(() => !!viewer.value && !viewer.value.guestMode)
    const saved = computed(() => (privateMode.value ? viewer.value!.data.saved : data.saved.value))
    const folders = computed(() =>
      privateMode.value ? viewer.value!.data.folders : data.folders.value,
    )
    const bookmarks = computed(() =>
      privateMode.value ? viewer.value!.data.bookmarks : collections.value,
    )
    const scopeKey = shallowRef(0)
    function enable(factory: typeof account) {
      viewer.value = factory(
        () => ({
          saved: [...data.saved.value],
          bookmarks: [...collections.value],
          folders: data.folders.value.map((f) => ({ ...f, ids: [...f.ids] })),
        }),
        () => {
          revert = undefined
          notice.value = undefined
          scopeKey.value++
        },
        load,
      )
    }
    onScopeDispose(() => viewer.value?.dispose())
    function send(command: Command, title: string, added: boolean | null = null) {
      const rollback = viewer.value?.send(command)
      if (rollback) announce(title, added, rollback)
    }
    const actions = useLibraryActions(data)
    const notice = shallowRef<{ title: string; added: boolean | null }>()
    let revert: (() => void) | undefined

    function sync(event: StorageEvent) {
      // Token writes precede the library write. Undo reads them on demand.
      if (event.key === null || (event.key.startsWith('ndv.') && event.key !== 'ndv.undo.v1'))
        load()
    }
    if (typeof window !== 'undefined' && !access) {
      const restore = (event: PageTransitionEvent) => {
        if (event.persisted) load()
      }
      window.addEventListener('storage', sync)
      window.addEventListener('pageshow', restore)
      onScopeDispose(() => window.removeEventListener('pageshow', restore))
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
      if (privateMode.value) return send({ type: 'unsave', ids: items }, title, false)
      announce(title, false, actions.remove(items))
    }

    function toggle(id: number) {
      if (saved.value.includes(id)) return remove([id])
      if (privateMode.value) return send({ type: 'save', ids: [id] }, titleFor(id), true)
      announce(titleFor(id), true, actions.save(id))
    }

    function edit(change: FolderEdit, message: string) {
      if (privateMode.value) {
        if (change.kind === 'create')
          return send(
            {
              type: 'createFolder',
              folderId: change.folder.id,
              name: change.folder.name,
              ids: change.folder.ids,
            },
            message,
          )
        if (change.kind === 'delete')
          return send({ type: 'deleteFolder', folderId: change.id }, message)
        return send({ type: change.kind, folderId: change.id, ids: change.ids }, message)
      }
      const rollback = actions.edit(change)
      if (rollback) announce(message, null, rollback)
    }

    function bookmark(name: string) {
      if (privateMode.value)
        return send(
          { type: bookmarks.value.includes(name) ? 'unbookmark' : 'bookmark', releaseId: name },
          bookmarks.value.includes(name) ? 'Collection removed' : 'Collection saved',
        )
      announce(
        snapshot.value.releases.find((release) => release.id === name)?.title ?? 'Collection',
        !collections.value.includes(name),
        actions.bookmark(name),
      )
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

    // Unavailable records survive ordinary history edits, including offline fallback.
    function clearUnavailableDownloads() {
      announce(
        'Unavailable requests cleared',
        null,
        actions.clearHistory('downloads', (id) => !snapshot.value.byId.has(id)),
      )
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
      folders,
      bookmarks,
      viewer,
      scopeKey,
      enable,
      send,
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
      clearUnavailableDownloads,
      load,
    }
  })
}

export const useLibraryStore = defineLibraryStore()
