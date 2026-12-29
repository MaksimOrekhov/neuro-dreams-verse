import { computed, shallowRef, watch } from 'vue'
import { useEventListener } from '@vueuse/core'
import type { Filing } from '../../libraryActions'
import { library, read, temporary, write } from '../library'
import { announce } from '../state'
import { desktop, enabled, previewMode, previews } from './channel'

// The account journal only understands mobile work IDs. Keep Desktop additions
// on this device, isolated by account and source, even when the flag is off.
const key = computed(() => {
  const account = library.viewer
  const owner = !account || account.guestMode ? 'guest' : account.sync?.owner
  return enabled && owner ? 'desktop.' + (previewMode ? 'samples.' : 'works.') + owner : ''
})
type Favorite = { slug: string; folders: string[] }
// Numbers are ordering anchors only. They never add a favorite to the library.
type Entry = Favorite | number
const entries = shallowRef<Entry[]>([])
const favorites = computed(() => entries.value.filter((e): e is Favorite => typeof e !== 'number'))
const slugs = computed(() => favorites.value.map((e) => e.slug))

function readEntries() {
  const list = key.value ? read<unknown[]>(key.value, []) : []
  const seen = new Set<string | number>()
  const rows: Entry[] = []
  for (const raw of list) {
    if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0 && !seen.has(raw)) {
      rows.push(raw)
      seen.add(raw)
      continue
    }
    // NDV-052D stored bare slugs, newest first.
    const row = typeof raw === 'string' ? { slug: raw, folders: [] } : raw
    if (!row || typeof row !== 'object' || !('slug' in row) || !('folders' in row)) continue
    const { slug, folders } = row
    if (
      typeof slug !== 'string' ||
      !/^[a-z0-9-]+$/.test(slug) ||
      seen.has(slug) ||
      !Array.isArray(folders)
    )
      continue
    rows.push({
      slug,
      folders: [...new Set(folders.filter((f): f is string => typeof f === 'string'))],
    })
    seen.add(slug)
  }
  return rows
}
function load() {
  entries.value = readEntries()
}
export function useFavoriteSync() {
  watch(key, load, { immediate: true })
  useEventListener('storage', (event) => {
    if (!event.key || event.key === 'ndv.preferences.' + key.value) load()
  })
  useEventListener('pageshow', (event) => {
    if (event.persisted) load()
  })
  return computed(() =>
    handles.value.size
      ? slugs.value.filter((slug) => handles.value.has(slug)).length
      : slugs.value.length,
  )
}

// Walk oldest first, placing each desktop favorite after the closest mobile
// favorite still present. Mobile order, including synced changes, is authoritative.
const ordered = computed(() => {
  const mobile = library.saved
  const active = new Set(mobile)
  const groups = new Map<number | undefined, Favorite[]>()
  let anchor: number | undefined
  for (const e of [...entries.value].reverse()) {
    if (typeof e === 'number') {
      if (active.has(e)) anchor = e
    } else {
      const group = groups.get(anchor) ?? []
      group.push(e)
      groups.set(anchor, group)
    }
  }
  const result: Entry[] = [...(groups.get(undefined) ?? [])]
  for (const id of mobile) result.push(id, ...(groups.get(id) ?? []))
  return result.reverse()
})

// Negative handles exist only in the picker and selection model, never in the
// mobile store, analytics, history or account commands.
export const handle = (work: { id: number }) => -Math.abs(work.id)
const handles = computed(() => {
  const works = desktop.value?.snapshot.editions.flatMap((e) => e.works) ?? previews.value
  return new Map(works.map((w) => [w.slug, handle(w)]))
})
export const savedOrder = computed(() =>
  ordered.value.flatMap((e) => (typeof e === 'number' ? [e] : (handles.value.get(e.slug) ?? []))),
)
export const savedFolders = computed(() => {
  if (!favorites.value.length) return library.folders
  const folders = library.folders.map((f) => ({ ...f, ids: [...f.ids] }))
  const index = new Map(folders.map((f) => [f.id, f.ids]))
  for (const entry of favorites.value) {
    const id = handles.value.get(entry.slug)
    if (id !== undefined) for (const folder of entry.folders) index.get(folder)?.push(id)
  }
  return folders
})

function change(next: Entry[], message: string, mobile?: () => boolean | void) {
  const scope = key.value
  const before = entries.value
  if (!scope) return false
  function current(expected: Entry[]) {
    return (
      key.value === scope &&
      entries.value === expected &&
      (temporary.value || JSON.stringify(readEntries()) === JSON.stringify(expected))
    )
  }
  if (!current(before)) {
    load()
    announce('Your library changed. Please try again.')
    return false
  }
  if (mobile && mobile() === false) return false
  function commit(value: Entry[]) {
    entries.value = value
    write(scope, value)
  }
  const after = next.some((e) => typeof e !== 'number') ? next : []
  commit(after)
  announce(message, () => {
    if (!current(after)) return announce('Newer changes kept')
    const result = mobile ? library.undo() : 'applied'
    if (result === 'skipped') return announce('Newer changes kept')
    commit(before)
    announce(
      result === 'partial'
        ? 'Undo partially applied. Newer changes kept.'
        : result === 'requested'
          ? 'Undo requested'
          : 'Undo applied',
    )
  })
  return true
}

export function useDesktopFavorites() {
  function toggle(slug: string) {
    const saved = slugs.value.includes(slug)
    change(
      saved
        ? ordered.value.filter((e) => typeof e === 'number' || e.slug !== slug)
        : [{ slug, folders: [] }, ...ordered.value],
      saved ? 'Removed from Saved' : 'Saved on this device',
    )
  }
  return { slugs, toggle, canSave: computed(() => !!key.value) }
}

function split(ids: number[]) {
  const selected = new Set(ids)
  const mobile = ids.filter((id) => id >= 0)
  const includes = (e: Entry): e is Favorite =>
    typeof e !== 'number' && selected.has(handles.value.get(e.slug) ?? Number.NaN)
  return { mobile, includes }
}

export function removeSaved(ids: number[], folder?: string) {
  const { mobile, includes } = split(ids)
  const message = folder ? 'Removed from folder' : 'Removed from Saved'
  const apply = () =>
    folder
      ? library.edit({ kind: 'remove', id: folder, ids: mobile }, message)
      : library.remove(mobile)
  if (mobile.length === ids.length) return apply()
  const next = ordered.value.flatMap<Entry>((entry) => {
    if (!includes(entry)) return [entry]
    return folder ? [{ ...entry, folders: entry.folders.filter((f) => f !== folder) }] : []
  })
  return change(next, message, mobile.length ? apply : undefined)
}

export function fileSaved(filing: Filing, message: string) {
  const { ids, to, from, create } = filing
  const { mobile, includes } = split(ids)
  if (mobile.length === ids.length) return library.file(filing, message)
  if (favorites.value.filter(includes).length !== ids.length - mobile.length) return false
  const next = ordered.value.map((entry) => {
    if (!includes(entry)) return entry
    const folders = new Set(entry.folders.filter((id) => id !== from))
    for (const id of to) folders.add(id)
    if (create) folders.add(create.id)
    return { ...entry, folders: [...folders] }
  })
  const destinations = to.filter(
    (id) => from || mobile.some((n) => !library.folders.find((f) => f.id === id)?.ids.includes(n)),
  )
  if (mobile.length && (create || destinations.length))
    return change(next, message, () =>
      library.file({ ...filing, ids: mobile, to: destinations }, message),
    )
  return change(
    next,
    message,
    create
      ? () => library.edit({ kind: 'create', folder: { ...create, ids: [] } }, message)
      : undefined,
  )
}
