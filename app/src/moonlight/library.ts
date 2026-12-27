import { createPinia, storeToRefs } from 'pinia'
import { computed, ref } from 'vue'
import { defineLibraryStore, useLibraryStore } from '../stores/library'
import { scopedIds } from '../library'
import { snapshot } from '../snapshot'
import { reserved } from '../account/model'
export { guestId as folderId } from '../storage'
export type { Folder } from '../library'

// Route, shell and the optional account session share the production store.
export const pinia = createPinia()
// Hydrate public HTML against its empty, anonymous state before reading this tab.
export const publicDocument =
  typeof document === 'undefined' || !!document.getElementById('app')?.dataset.path
export const library = publicDocument
  ? defineLibraryStore(undefined, true)(pinia)
  : useLibraryStore(pinia)
export const { dense, compact, recovered } = storeToRefs(library)
export const known = { has: (id: number) => snapshot.value.byId.has(id) }

// Guest storage and the account journal both append favorites. R2 displays
// newest first, while recent views and requests are already newest first.
export function libraryIds(view: string) {
  return [
    ...scopedIds(view, library.saved, library.recent, library.requests, library.folders),
  ].reverse()
}

export function invalidName(name: string) {
  return (
    name.length > 32 ||
    name.includes('\0') ||
    new TextDecoder().decode(new TextEncoder().encode(name)) !== name ||
    (!!library.viewer?.sync && reserved(name))
  )
}

// Device and autoplay are browser preferences, never account commands. A
// damaged preference must not switch the guest library into memory-only mode.
const preferences = 'ndv.preferences.'
const preferenceFailure = ref(false)
export const temporary = computed(() => library.temporary || preferenceFailure.value)
export function read<T>(key: string, fallback: T): T {
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    (publicDocument && !document.getElementById('app')?.dataset.hydrated)
  )
    return fallback
  try {
    const raw = localStorage.getItem(preferences + key)
    if (!raw) return fallback
    const parsed: unknown = JSON.parse(raw)
    if (
      parsed !== null &&
      typeof parsed === typeof fallback &&
      Array.isArray(parsed) === Array.isArray(fallback)
    )
      return parsed as T
  } catch (error) {
    if (!(error instanceof SyntaxError)) preferenceFailure.value = true
  }
  return fallback
}
export function write(key: string, value: unknown) {
  if (library.temporary) return
  try {
    localStorage.setItem(preferences + key, JSON.stringify(value))
    preferenceFailure.value = false
  } catch {
    preferenceFailure.value = true
  }
}
