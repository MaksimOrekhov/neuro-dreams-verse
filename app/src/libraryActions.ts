import { assign, removeSaved, without, type Folder } from './library.ts'
import type { useLibraryStorage } from './storage'

export type UndoOutcome = 'applied' | 'partial' | 'skipped'

function outcome(restored: number, expected: number): UndoOutcome {
  return !restored ? 'skipped' : restored < expected ? 'partial' : 'applied'
}

export type FolderEdit =
  | { kind: 'create'; folder: Folder }
  | { kind: 'delete'; id: string }
  | { kind: 'rename'; id: string; name: string }
  | { kind: 'add' | 'remove'; id: string; ids: number[] }

export type Filing = {
  ids: number[]
  to: string[]
  from?: string
  create?: Pick<Folder, 'id' | 'name'>
}

// Reinsert only missing items after their nearest surviving predecessor.
// Keep the current order of everything else, including new items from another tab.
function restoreOrder<T>(current: T[], order: T[], removed: T[]) {
  const result = [...current]
  let position = 0
  for (const item of order) {
    const index = result.indexOf(item)
    if (index >= 0) position = index + 1
    else if (removed.includes(item)) result.splice(position++, 0, item)
  }
  return result
}

const favorite = (id: number) => 'saved:' + id
const album = (id: string) => 'folder:' + id
const member = (folder: string, id: number) => 'member:' + folder + ':' + id

export function useLibraryActions(library: ReturnType<typeof useLibraryStorage>) {
  const { saved, folders, recent, requests, load, mark, tokenFor } = library

  // An unfiled member no longer receives folder edits when its favorite is removed.
  // Remember the save independently. Untouched legacy saves have no token.
  function sameSave(ids: number[]) {
    const original = new Map(ids.map((id) => [id, tokenFor(favorite(id))]))
    return (id: number) => saved.value.includes(id) && original.get(id) === tokenFor(favorite(id))
  }

  function undo(revert: () => UndoOutcome) {
    let active = true
    return (): UndoOutcome => {
      if (!active) return 'skipped'
      active = false
      // The other tab's storage event may still be queued. In memory mode load is a no-op.
      load()
      return revert()
    }
  }

  function save(id: number) {
    const current = mark([favorite(id)])
    saved.value = assign(saved.value, [id])
    return undo(() => {
      // A newer folder assignment relies on this favorite.
      if (current(favorite(id)) && !folders.value.some((folder) => folder.ids.includes(id))) {
        saved.value = without(saved.value, [id])
        return 'applied'
      }
      return 'skipped'
    })
  }

  function bookmark(id: string) {
    const { collections } = library
    const order = collections.value
    const removing = order.includes(id)
    const key = 'bookmark:' + id
    const current = mark([key])
    collections.value = removing ? order.filter((item) => item !== id) : [...order, id]
    return undo(() => {
      if (!current(key)) return 'skipped'
      collections.value = removing
        ? restoreOrder(collections.value, order, [id])
        : collections.value.filter((item) => item !== id)
      return 'applied'
    })
  }

  function remove(items: number[]) {
    const order = saved.value
    const removed = order.filter((id) => items.includes(id))
    const memberships = new Map(
      folders.value
        .filter((folder) => folder.ids.some((id) => removed.includes(id)))
        .map((folder) => [folder.id, folder.ids]),
    )
    const next = removeSaved(order, folders.value, removed)
    const keys = removed.map(favorite)
    for (const [folder, ids] of memberships) {
      keys.push(
        album(folder),
        ...removed.filter((id) => ids.includes(id)).map((id) => member(folder, id)),
      )
    }
    const current = mark(keys)
    saved.value = next.saved
    folders.value = next.folders
    return undo(() => {
      // A re-saved work keeps its newer position and folder choices.
      const missing = without(removed, saved.value).filter((id) => current(favorite(id)))
      saved.value = restoreOrder(saved.value, order, missing)
      let restored = missing.length
      let expected = removed.length
      for (const [folderId, previous] of memberships) {
        expected += previous.filter((id) => removed.includes(id)).length
        const folder = folders.value.find((f) => f.id === folderId)
        if (!folder) continue
        const count = folder.ids.length
        folder.ids = restoreOrder(
          folder.ids,
          previous,
          missing.filter((id) => current(member(folderId, id))),
        )
        restored += folder.ids.length - count
      }
      return outcome(restored, expected)
    })
  }

  function edit(change: FolderEdit) {
    if (change.kind === 'create') {
      const { id, name, ids } = change.folder
      const current = mark([album(id), ...ids.map((item) => member(id, item))])
      folders.value = [...folders.value, change.folder]
      return undo(() => {
        // Never delete a folder that another tab has since edited.
        if (!current(album(id))) return 'skipped'
        const count = folders.value.length
        folders.value = folders.value.filter(
          (folder) =>
            folder.id !== id ||
            folder.name !== name ||
            folder.ids.length !== ids.length ||
            folder.ids.some((item, i) => item !== ids[i]),
        )
        return outcome(count - folders.value.length, 1)
      })
    }

    const folder = folders.value.find((item) => item.id === change.id)
    if (!folder) return
    if (change.kind === 'rename') {
      const previous = folder.name
      const key = 'rename:' + folder.id
      const current = mark([album(folder.id), key])
      folder.name = change.name
      return undo(() => {
        const renamed = folders.value.find((f) => f.id === change.id)
        if (!current(key) || renamed?.name !== change.name) return 'skipped'
        const occupied = folders.value.some(
          (f) =>
            f.id !== change.id && f.name.trim().toLowerCase() === previous.trim().toLowerCase(),
        )
        if (occupied) return 'skipped'
        renamed.name = previous
        return 'applied'
      })
    }
    if (change.kind === 'delete') {
      const unchanged = sameSave(folder.ids)
      const current = mark([album(folder.id), ...folder.ids.map((id) => member(folder.id, id))])
      const order = folders.value.map((item) => item.id)
      folders.value = folders.value.filter((item) => item.id !== folder.id)
      return undo(() => {
        if (!current(album(folder.id))) return 'skipped'
        if (
          folders.value.some(
            (item) =>
              item.id === folder.id ||
              item.name.trim().toLowerCase() === folder.name.trim().toLowerCase(),
          )
        )
          return 'skipped'
        const ids = folder.ids.filter(unchanged)
        const restored = restoreOrder(
          folders.value.map((item) => item.id),
          order,
          [folder.id],
        )
        folders.value.splice(restored.indexOf(folder.id), 0, { ...folder, ids })
        return outcome(1 + ids.length, 1 + folder.ids.length)
      })
    }

    const before = folder.ids
    const adding = change.kind === 'add'
    const changed = change.ids.filter(
      (id) => saved.value.includes(id) && before.includes(id) !== adding,
    )
    const unchanged = sameSave(changed)
    const matches = mark([album(folder.id), ...changed.map((id) => member(folder.id, id))])
    folder.ids = adding ? assign(before, changed) : without(before, changed)
    return undo(() => {
      const current = folders.value.find((item) => item.id === change.id)
      if (!current) return 'skipped'
      const count = current.ids.length
      const pending = changed.filter((id) => matches(member(change.id, id)))
      current.ids = adding
        ? without(current.ids, pending)
        : restoreOrder(current.ids, before, pending.filter(unchanged))
      return outcome(Math.abs(current.ids.length - count), changed.length)
    })
  }

  // A single edit can save new favorites, file them to several albums and
  // move others. One token batch and one load for Undo avoid overwriting
  // preceding inverse operations with a stale snapshot from storage.
  function file({ ids, to, from, create }: Filing) {
    const favorites = new Set(saved.value)
    const added = ids.filter((id) => !favorites.has(id))
    const source = folders.value.find((f) => f.id === from)
    const before = source?.ids
    const changes = folders.value
      .filter((f) => to.includes(f.id))
      .map((folder) => {
        const existing = new Set(folder.ids)
        return { folder, added: ids.filter((id) => !existing.has(id)) }
      })
      .filter((change) => change.added.length)
    if (!added.length && !source && !create && !changes.length) return
    const keys = (id: string, values: number[]) => [album(id), ...values.map((n) => member(id, n))]
    const current = mark([
      ...added.map(favorite),
      ...changes.flatMap((c) => keys(c.folder.id, c.added)),
      ...(source ? keys(source.id, ids) : []),
      ...(create ? keys(create.id, ids) : []),
    ])
    if (added.length) saved.value = assign(saved.value, added)
    const unchanged = sameSave(ids)
    if (source) source.ids = without(source.ids, ids)
    for (const change of changes) change.folder.ids = assign(change.folder.ids, change.added)
    if (create) folders.value.push({ ...create, ids: [...ids] })
    return undo(() => {
      let expected =
        added.length + (create ? 1 : 0) + (before?.filter((id) => ids.includes(id)).length ?? 0)
      let restored = 0
      if (create && current(album(create.id)) && folders.value.some((f) => f.id === create.id)) {
        restored++
        folders.value = folders.value.filter((f) => f.id !== create.id)
      }
      for (const change of changes) {
        expected += change.added.length
        const folder = folders.value.find((f) => f.id === change.folder.id)
        if (folder) {
          const touched = change.added.filter((id) => current(member(folder.id, id)))
          const count = folder.ids.length
          folder.ids = without(folder.ids, touched)
          restored += count - folder.ids.length
        }
      }
      const original = folders.value.find((f) => f.id === from)
      if (original && before) {
        const recover = ids.filter((id) => unchanged(id) && current(member(original.id, id)))
        const count = original.ids.length
        original.ids = restoreOrder(original.ids, before, recover)
        restored += original.ids.length - count
      }
      const filed = new Set(folders.value.flatMap((f) => f.ids))
      const removable = added.filter((id) => current(favorite(id)) && !filed.has(id))
      const count = saved.value.length
      if (removable.length) saved.value = without(saved.value, removable)
      return outcome(restored + count - saved.value.length, expected)
    })
  }

  function clearHistory(
    scope: 'recent' | 'downloads',
    available: (id: number) => boolean = () => true,
  ) {
    if (scope === 'recent') {
      const prior = recent.value
      const retained = prior.filter((id) => !available(id))
      recent.value = retained
      return undo(() => {
        // A visit in another tab can move an existing ID back to the front.
        // Only the longest tail still in its original order can be interleaved.
        let start = recent.value.length
        let limit = retained.length
        while (start) {
          const index = retained.indexOf(recent.value[start - 1])
          if (index < 0 || index >= limit) break
          limit = index
          start--
        }
        const newer = recent.value.slice(0, start)
        const count = recent.value.length
        recent.value = assign(
          newer,
          prior.filter((id) => !retained.includes(id) || recent.value.includes(id)),
        ).slice(0, 8)
        return outcome(recent.value.length - count, prior.length - retained.length)
      })
    }
    const order = requests.value
    const retained = order.filter((r) => !available(r.id))
    const prior = order.filter((r) => available(r.id))
    requests.value = retained
    return undo(() => {
      // Preserve interleaving when the retained tail survived across tabs.
      const offset = requests.value.length - retained.length
      const intact =
        offset >= 0 &&
        retained.every((r, i) => JSON.stringify(requests.value[offset + i]) === JSON.stringify(r))
      const count = requests.value.length
      requests.value = intact
        ? [...requests.value.slice(0, offset), ...order].slice(0, 100)
        : [...requests.value, ...prior].slice(0, 100)
      return outcome(requests.value.length - count, prior.length)
    })
  }

  return { save, remove, bookmark, edit, file, clearHistory }
}
