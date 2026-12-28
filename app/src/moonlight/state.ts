import { track } from '../analytics/events'
import { ref, shallowRef, computed, watch } from 'vue'
import { storeToRefs } from 'pinia'
import type { Work } from './catalog'
import { known, library } from './library'
export { back, copyLink, share, cancelOriginal, downloadOriginal } from './actions'

export const picked = ref(0)
export const exposure = ref(0)
export const { recent, requests: log, bookmarks: savedSeries } = storeToRefs(library)
export const saved = computed(() => library.saved.filter((id) => known.has(id)).reverse())
export const downloads = computed(() => log.value.map((x) => x.id))
export const feedbackHost = shallowRef<HTMLElement>()
export const notice = ref('')
export const undo = shallowRef<(() => void) | undefined>()
export const pickFolders = ref<number[]>([])
export const manualLink = ref('')
export const folderSource = ref('')
export const transfer = ref('')
export const failed = shallowRef<Work>()
let timer: number
export const pauseNotice = () => clearTimeout(timer)
export function dismiss() {
  pauseNotice()
  notice.value = ''
  undo.value = undefined
}
export function resumeNotice() {
  pauseNotice()
  if (transfer.value || failed.value || !notice.value) return
  timer = window.setTimeout(dismiss, undo.value ? 8500 : 3200)
}
// File progress and Retry occupy the same live region as Undo.
watch([transfer, failed], resumeNotice)
export function announce(message: string, action?: () => void) {
  notice.value = message
  undo.value = action
  resumeNotice()
}

// Undo runs the store's guarded inverse against the latest data. Never replay
// an old copy of the library over changes made in another tab or account.
watch(
  () => library.notice,
  (entry) => {
    if (!entry) return
    announce(
      entry.added === null
        ? entry.title
        : entry.added
          ? 'Saved to your library'
          : 'Removed from Saved',
      () => {
        const messages = {
          applied: 'Undo applied',
          partial: 'Undo partially applied. Newer changes kept.',
          skipped: 'Undo skipped. Newer changes kept.',
          requested: 'Undo requested',
        }
        announce(messages[library.undo()])
      },
    )
  },
  { flush: 'sync' },
)
watch(
  () => library.scopeKey,
  () => {
    dismiss()
    pickFolders.value = []
  },
  { flush: 'sync' },
)

export function save(id: number) {
  const before = library.saved.includes(id)
  library.toggle(id)
  if (before !== library.saved.includes(id))
    track({ event: before ? 'artwork_removed' : 'artwork_saved', id })
}
export function addSaved(ids: number[]) {
  const fresh = [...new Set(ids)].filter((id) => known.has(id) && !library.saved.includes(id))
  if (!fresh.length) {
    announce('Already in Saved')
    return true
  }
  const ok = library.file(
    { ids: fresh.reverse(), to: [] },
    fresh.length === 1 ? 'Saved to your library' : fresh.length + ' artworks saved',
  )
  if (!ok) announce('Unable to save. Check your account and try again.')
  return ok
}
export function saveSeries(id: string) {
  const before = savedSeries.value.includes(id)
  library.bookmark(id)
  if (before !== savedSeries.value.includes(id))
    track({ event: before ? 'collection_removed' : 'collection_saved', release: id })
}
export function addDownload(
  id: number,
  format: 'JPG' | 'WebP',
  dimensions: { width: number; height: number },
) {
  library.request(id, format, dimensions)
}
export function visit(id: number) {
  if (known.has(id)) library.visit(id)
}
let filed: (() => void) | undefined
export function openFolders(ids: number[], source = '', onSuccess?: () => void) {
  folderSource.value = source
  filed = onSuccess
  pickFolders.value = [...new Set(ids)]
}
export function closeFolders(success = false) {
  if (success) track({ event: 'folder_used' })
  if (success) filed?.()
  filed = undefined
  pickFolders.value = []
}
export function clearLog(kind: 'recent' | 'downloads', unavailable = false) {
  library.clearHistory(kind, unavailable)
}
