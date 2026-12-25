import type { operations } from '../generated/api'
import { releaseId } from '../content/schema.ts'
import { assign, without, removeSaved } from '../library.ts'
type Apply = operations['applyLibraryOperation']
export type Library = operations['getLibrary']['responses'][200]['content']['application/json']
export type Operation = Apply['requestBody']['content']['application/json']
export type Command = Operation['command']
export type Receipt = Apply['responses'][200]['content']['application/json']
export type Conflict = Apply['responses'][409]['content']['application/json']
export type Guest = Omit<Library, 'revision'>
export const empty = (): Library => ({ revision: '0', saved: [], bookmarks: [], folders: [] })
export const reserved = (name: string) =>
  ['saved', 'all saved', 'recent', 'downloads'].includes(name.trim().toLowerCase())
export function project(s: Library, c: Command): Library {
  switch (c.type) {
    case 'save':
      return { ...s, saved: assign(s.saved, c.ids) }
    case 'unsave':
      return { ...s, ...removeSaved(s.saved, s.folders, c.ids) }
    case 'bookmark':
      return s.bookmarks.includes(c.releaseId)
        ? s
        : { ...s, bookmarks: [...s.bookmarks, c.releaseId] }
    case 'unbookmark':
      return { ...s, bookmarks: s.bookmarks.filter((id) => id !== c.releaseId) }
    case 'createFolder':
      return !c.folderId || s.folders.some((f) => f.id === c.folderId)
        ? s
        : {
            ...s,
            folders: [...s.folders, { id: c.folderId, name: c.name.trim(), ids: c.ids ?? [] }],
          }
    case 'deleteFolder':
      return { ...s, folders: s.folders.filter((f) => f.id !== c.folderId) }
    case 'renameFolder':
      return {
        ...s,
        folders: s.folders.map((f) => (f.id === c.folderId ? { ...f, name: c.name.trim() } : f)),
      }
    case 'move':
      return project(project(s, { type: 'remove', folderId: c.from, ids: c.ids }), {
        type: 'add',
        folderId: c.to,
        ids: c.ids,
      })
    case 'add':
    case 'remove':
      return {
        ...s,
        folders: s.folders.map((f) =>
          f.id === c.folderId
            ? { ...f, ids: c.type === 'add' ? assign(f.ids, c.ids) : without(f.ids, c.ids) }
            : f,
        ),
      }
    case 'undo':
      return s
  }
}

export function preview(
  guest: Guest,
  server: Library,
  works: ReadonlySet<number>,
  releases: ReadonlySet<string>,
) {
  const known = new Set(server.saved),
    marked = new Set(server.bookmarks)
  const saved = guest.saved.filter((id) => !known.has(id) && works.has(id))
  const bookmarks = guest.bookmarks.filter(
    (id) => !marked.has(id) && releaseId(id) && releases.has(id),
  )
  const duplicate = guest.saved.filter((id) => known.has(id)).length
  const unavailable =
    guest.saved.length -
    saved.length -
    duplicate +
    guest.bookmarks.filter((id) => !marked.has(id)).length -
    bookmarks.length
  const names = new Set(server.folders.map((f) => f.name.toLowerCase()))
  const available = new Set([...known, ...saved])
  const folders = guest.folders.map((f) => {
    let name = f.name.trim()
    if (
      !name ||
      name.includes('\0') ||
      new TextDecoder().decode(new TextEncoder().encode(name)) !== name
    )
      name = 'Imported'
    const base = name
    for (let n = 2; names.has(name.toLowerCase()) || reserved(name); n++) {
      const suffix = ' (' + n + ')'
      name =
        base
          .slice(0, 32 - suffix.length)
          .replace(/[\uD800-\uDBFF]$/, '')
          .trimEnd() + suffix
    }
    names.add(name.toLowerCase())
    return { original: f.name, name, ids: f.ids.filter((id) => available.has(id)) }
  })
  return { saved, bookmarks, folders, duplicate, unavailable }
}
export function batch(plan: ReturnType<typeof preview>) {
  const commands: Command[] = []
  for (let i = 0; i < plan.saved.length; i += 1000)
    commands.push({ type: 'save', ids: plan.saved.slice(i, i + 1000) })
  for (const releaseId of plan.bookmarks) commands.push({ type: 'bookmark', releaseId })
  for (const { name, ids } of plan.folders) {
    const folderId = crypto.randomUUID()
    commands.push({ type: 'createFolder', folderId, name, ids: ids.slice(0, 1000) })
    for (let i = 1000; i < ids.length; i += 1000)
      commands.push({ type: 'add', folderId, ids: ids.slice(i, i + 1000) })
  }
  return commands
}

export const explanation: Record<Conflict['reason'], string> = {
  STALE_REVISION:
    'Another device changed your library. Review the current account before applying this change.',
  OPERATION_REUSED: 'This change has already been used. Keep the account version.',
  UNKNOWN_WORK: 'A wallpaper is no longer available.',
  UNKNOWN_RELEASE: 'A collection is no longer available.',
  NOT_SAVED: 'A wallpaper is no longer saved.',
  NOT_MEMBER: 'A wallpaper has left this folder.',
  FOLDER_NOT_FOUND: 'This folder was deleted on another device.',
  NAME_TAKEN: 'This folder name is already in use.',
  INVALID_MOVE: 'Choose a different destination.',
  NOT_UNDOABLE: 'This change can no longer be undone.',
  ALREADY_UNDONE: 'This change has already been undone.',
  REVISION_LIMIT: 'This library has reached its change limit.',
}
export const describe: Record<Command['type'], string> = {
  save: 'Save wallpapers',
  unsave: 'Remove favorites',
  bookmark: 'Save collection',
  unbookmark: 'Remove collection',
  createFolder: 'Create folder',
  renameFolder: 'Rename folder',
  deleteFolder: 'Delete folder',
  add: 'Add to folder',
  remove: 'Unfile wallpapers',
  move: 'Move wallpapers',
  undo: 'Undo change',
}
