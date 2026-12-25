import type { Command, Reason, Ref, Result } from './contract'

export type Value = { rank: string; name?: string }
export type Patch = { item: Ref; value?: Value; guards?: string[] }
export type State = {
  saved: Map<number, Value>
  bookmarks: Map<string, Value>
  folders: Map<string, Value>
  members: Map<string, Map<number, Value>>
}
export class Conflict extends Error {
  constructor(readonly reason: Reason) {
    super(reason)
  }
}
export function key(item: Ref) {
  switch (item.kind) {
    case 'folder':
      return 'f:' + item.folderId
    case 'saved':
      return 's:' + item.workId
    case 'member':
      return 'm:' + item.folderId + ':' + item.workId
    case 'bookmark':
      return 'b:' + item.releaseId
  }
}
const saved = (workId: number): Ref => ({ kind: 'saved', workId })
const member = (folderId: string, workId: number): Ref => ({ kind: 'member', folderId, workId })
const life = (id: string) => 'life:' + id
const contents = (id: string) => 'contents:' + id
export function clocks(changes: Patch[], rename: boolean) {
  const keys = new Set<string>()
  for (const { item } of changes) {
    keys.add(key(item))
    if (item.kind === 'member') keys.add(contents(item.folderId))
    if (item.kind === 'folder' && !rename) keys.add(life(item.folderId))
  }
  return [...keys]
}
const taken = (s: State, id: string, name: string) =>
  [...s.folders].some(([other, f]) => other !== id && f.name?.toLowerCase() === name.toLowerCase())

export function plan(
  s: State,
  c: Exclude<Command, { type: 'undo' }>,
  revision: bigint,
  folderId: string,
) {
  const changes: Patch[] = [],
    inverse: Patch[] = []
  let ordinal = 0n
  function append() {
    return { rank: String(revision * 10000n + ordinal++) }
  }
  function set(item: Ref, prior?: Value, value?: Value, guards?: string[]) {
    if (prior === value) return
    changes.push({ item, value })
    inverse.push({ item, value: prior, guards })
  }
  function folder(id: string) {
    const found = s.folders.get(id)
    if (!found) throw new Conflict('FOLDER_NOT_FOUND')
    return found
  }
  function edit(id: string, work: number, add: boolean, extra: string[] = []) {
    if (add && !s.saved.has(work)) throw new Conflict('NOT_SAVED')
    const prior = s.members.get(id)?.get(work)
    if (Boolean(prior) === add) return
    set(member(id, work), prior, add ? append() : undefined, [key(saved(work)), life(id), ...extra])
  }
  switch (c.type) {
    case 'save':
      for (const id of c.ids) if (!s.saved.has(id)) set(saved(id), undefined, append())
      break
    case 'unsave': {
      const removed = new Set(c.ids)
      for (const id of c.ids) set(saved(id), s.saved.get(id))
      for (const [id, items] of s.members)
        for (const work of items.keys()) if (removed.has(work)) edit(id, work, false)
      break
    }
    case 'bookmark':
    case 'unbookmark': {
      const old = s.bookmarks.get(c.releaseId)
      if (Boolean(old) !== (c.type === 'bookmark'))
        set({ kind: 'bookmark', releaseId: c.releaseId }, old, old ? undefined : append())
      break
    }
    case 'createFolder':
    case 'renameFolder': {
      const create = c.type === 'createFolder'
      const id = create ? folderId : c.folderId
      const old = create ? undefined : folder(id)
      const name = c.name.trim()
      if (taken(s, id, name)) throw new Conflict('NAME_TAKEN')
      if (old?.name !== name)
        set(
          { kind: 'folder', folderId: id },
          old,
          { ...(old ?? append()), name },
          create ? [contents(id)] : [],
        )
      if (create) for (const work of c.ids ?? []) edit(id, work, true)
      break
    }
    case 'deleteFolder':
      set({ kind: 'folder', folderId: c.folderId }, folder(c.folderId))
      for (const work of s.members.get(c.folderId)?.keys() ?? []) edit(c.folderId, work, false)
      break
    case 'add':
    case 'remove':
      folder(c.folderId)
      for (const id of c.ids) edit(c.folderId, id, c.type === 'add')
      break
    case 'move':
      if (c.from === c.to) throw new Conflict('INVALID_MOVE')
      folder(c.from)
      folder(c.to)
      for (const id of c.ids) {
        if (!s.members.get(c.from)?.has(id)) throw new Conflict('NOT_MEMBER')
        // Both halves of a move depend on the same pair, even if already filed at destination.
        edit(c.from, id, false, [key(member(c.to, id)), life(c.to)])
        edit(c.to, id, true, [key(member(c.from, id)), life(c.from)])
      }
  }
  return { changes, inverse }
}

// Clocks survive deletion. A key changed and changed back still blocks an old inverse.
export function undo(s: State, inverse: Patch[], newer: Set<string>) {
  const changes: Patch[] = []
  const report: NonNullable<Result['undo']> = { restored: [], skipped: [] }
  const protectedWorks = new Set<number>()
  for (const items of s.members.values()) for (const id of items.keys()) protectedWorks.add(id)
  const blockedFolders = new Set<string>()
  for (const { item, value, guards } of inverse) {
    let reason: 'MODIFIED' | 'DEPENDENCY' | 'NAME_TAKEN' | undefined
    if (newer.has(key(item))) reason = 'MODIFIED'
    else if (guards?.some((k) => newer.has(k))) reason = 'DEPENDENCY'
    else if (item.kind === 'saved' && !value && protectedWorks.has(item.workId))
      reason = 'DEPENDENCY'
    else if (item.kind === 'folder' && value?.name && taken(s, item.folderId, value.name))
      reason = 'NAME_TAKEN'
    else if (item.kind === 'member' && blockedFolders.has(item.folderId)) reason = 'DEPENDENCY'
    if (reason) {
      if (item.kind === 'folder') blockedFolders.add(item.folderId)
      report.skipped.push({ item, reason })
    } else {
      changes.push({ item, value })
      report.restored.push(item)
    }
  }
  return { changes, report }
}
