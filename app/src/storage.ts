import { reactive, ref, toRefs, watch } from 'vue'
import type { Folder, RequestEntry } from './library'

// randomUUID requires HTTPS. Plain HTTP previews on a trusted LAN can still
// generate unique local folder IDs and Undo tokens with getRandomValues.
export function guestId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

const versionKey = 'ndv.version'
const version = '1'
const validId = (id: unknown): id is number =>
  typeof id === 'number' && Number.isSafeInteger(id) && id >= 0
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const ids = (value: unknown) => [...new Set(list(value).filter(validId))]
const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function readFolders(value: unknown, saved?: number[]) {
  const folders: Folder[] = []
  const names = new Set<string>()
  const keys = new Set(['recent', 'downloads'])
  const members = saved && new Set(saved)
  for (const entry of list(value)) {
    if (!object(entry)) continue
    const { id, name } = entry
    if (typeof id !== 'string' || !id.trim() || keys.has(id)) continue
    if (typeof name !== 'string' || !name.trim() || name.length > 32) continue
    const normalized = name.trim().toLowerCase()
    if (names.has(normalized)) continue
    names.add(normalized)
    keys.add(id)
    folders.push({ id, name, ids: ids(entry.ids).filter((item) => !members || members.has(item)) })
  }
  return folders
}

const positive = (n: unknown) => typeof n === 'number' && n > 0 && Number.isSafeInteger(n)

function validRequest(entry: unknown): entry is RequestEntry {
  return (
    object(entry) &&
    validId(entry.id) &&
    (entry.format === 'JPG' || entry.format === 'WebP') &&
    positive(entry.width) &&
    positive(entry.height) &&
    typeof entry.time === 'number' &&
    Number.isSafeInteger(entry.time) &&
    entry.time >= 0 &&
    entry.time <= 8640000000000000
  )
}

function validate(data: Record<string, unknown>) {
  // Folder membership can recover favorites if the saved list itself is unreadable.
  const saved = ids(data.saved)
  if (!Array.isArray(data.saved)) {
    const candidates = readFolders(data.folders)
    saved.push(...ids(candidates.flatMap((folder) => folder.ids)))
  }
  return {
    saved,
    folders: readFolders(data.folders, saved),
    collections: [
      ...new Set(
        list(data.collections).filter(
          (name): name is string =>
            typeof name === 'string' && name !== 'All' && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(name),
        ),
      ),
    ],
    recent: ids(data.recent).slice(0, 8),
    // Repeated requests for one artwork are distinct events.
    requests: list(data.requests)
      .filter(validRequest)
      .slice(0, 100)
      .map(({ id, format, width, height, time }) => ({ id, format, width, height, time })),
    dense: data.dense === true,
    compact: data.compact === true,
  }
}

type State = ReturnType<typeof validate>
export type StorageAccess = Pick<Storage, 'getItem' | 'setItem'>
const defaults = validate({})
const fields = Object.keys(defaults) as (keyof State)[]

// Keep the exact original bytes before replacing any damaged legacy value.
function quarantine(storage: StorageAccess, field: string, raw: string) {
  let index = 0
  while (true) {
    const key = 'ndv.recovery.' + field + '.' + index++
    const existing = storage.getItem(key)
    if (existing === raw) return
    if (existing === null) {
      storage.setItem(key, raw)
      return
    }
  }
}

export function useLibraryStorage(
  access: () => StorageAccess = () => window.localStorage,
  defer = false,
) {
  const state = reactive(validate({}))
  const temporary = ref(false)
  const recovered = ref(false)
  const snapshot = new Map<string, string>()
  const persisted = new Map<string, string | null>()
  let storage: StorageAccess
  const undoKey = 'ndv.undo.v1'
  let edits = new Map<string, string>()

  function readEdits() {
    const raw = storage.getItem(undoKey)
    if (raw === null) return new Map<string, string>()
    let pairs: unknown
    try {
      pairs = JSON.parse(raw)
    } catch {
      quarantine(storage, 'undo.v1', raw)
      storage.setItem(undoKey, '[]')
      recovered.value = true
      return new Map<string, string>()
    }
    if (
      !Array.isArray(pairs) ||
      !pairs.every(
        (pair) =>
          Array.isArray(pair) &&
          pair.length === 2 &&
          pair.every((value) => typeof value === 'string'),
      )
    )
      throw new Error('Unknown undo metadata')
    return new Map<string, string>(pairs)
  }

  // Keep the last operation per affected identity, including removals. A delayed
  // storage event cannot hide a remove/re-add cycle when Undo calls load().
  function mark(keys: string[]) {
    const token = guestId()
    if (!temporary.value) {
      try {
        if (checkVersion() === version) edits = readEdits()
        else temporary.value = true
      } catch {
        temporary.value = true
      }
    }
    for (const key of keys) {
      edits.delete(key)
      edits.set(key, token)
    }
    // Missing tokens fail closed. Keep at least the entire current batch.
    edits = new Map([...edits].slice(-Math.max(512, keys.length)))
    if (!temporary.value) {
      try {
        storage.setItem(undoKey, JSON.stringify([...edits]))
      } catch {
        temporary.value = true
      }
    }
    return (key: string) => edits.get(key) === token
  }

  function checkVersion() {
    const current = storage.getItem(versionKey)
    if (current !== null && current !== version) temporary.value = true
    return current
  }

  function load() {
    if (temporary.value) return
    const data: Record<string, unknown> = {}
    try {
      storage = access()
      const current = checkVersion()
      for (const field of fields) {
        const raw = storage.getItem('ndv.' + field)
        persisted.set(field, raw)
        if (raw === null) continue
        try {
          data[field] = JSON.parse(raw)
        } catch {
          continue
        }
        // A nonempty envelope may belong to a newer writer.
        const value = data[field]
        if (object(value) && Object.keys(value).length) temporary.value = true
      }
      const clean = validate(data)
      Object.assign(state, clean)
      if (temporary.value) return
      edits = readEdits()
      for (const field of fields) {
        const next = JSON.stringify(clean[field])
        snapshot.set(field, next)
        const raw = persisted.get(field)
        if (raw == null && next === JSON.stringify(defaults[field])) continue
        if (JSON.stringify(data[field]) === next) continue
        if (raw != null) quarantine(storage, field, raw)
        storage.setItem('ndv.' + field, next)
        persisted.set(field, next)
        recovered.value = true
      }
      if (current === null) storage.setItem(versionKey, version)
    } catch {
      temporary.value = true
    }
  }

  if (!defer) load()
  watch(state, () => {
    if (temporary.value) return
    try {
      if (checkVersion() !== version) {
        temporary.value = true
        return
      }
      const clean = validate(state)
      for (const field of fields) {
        const next = JSON.stringify(clean[field])
        if (next === snapshot.get(field)) continue
        // A newer write may have arrived before its storage event.
        if (storage.getItem('ndv.' + field) !== persisted.get(field)) {
          temporary.value = true
          return
        }
        storage.setItem('ndv.' + field, next)
        persisted.set(field, next)
        snapshot.set(field, next)
      }
    } catch {
      temporary.value = true
    }
  })

  const tokenFor = (key: string) => edits.get(key)
  return { ...toRefs(state), temporary, recovered, load, mark, tokenFor }
}
