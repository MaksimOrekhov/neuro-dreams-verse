export type Folder = { id: string; name: string; ids: number[] }
export type RequestEntry = {
  id: number
  format: 'WebP' | 'JPG'
  width: number
  height: number
  time: number
}

export function assign(ids: number[], items: number[]) {
  return [...new Set([...ids, ...items])]
}
export function without(ids: number[], items: number[]) {
  return ids.filter((id) => !items.includes(id))
}
export function removeSaved(saved: number[], folders: Folder[], items: number[]) {
  return {
    saved: without(saved, items),
    folders: folders.map((f) => ({ ...f, ids: without(f.ids, items) })),
  }
}
export function record(
  history: RequestEntry[],
  id: number,
  format: RequestEntry['format'],
  size: { width: number; height: number },
) {
  return [
    { id, format, width: size.width, height: size.height, time: Date.now() },
    ...history,
  ].slice(0, 100)
}
// Downloads supports text search only. Catalog filters never hide logged requests.
export function matchingRequests(history: RequestEntry[], pool: { id: number }[]) {
  const matches = new Set(pool.map((item) => item.id))
  return history.filter((request) => matches.has(request.id))
}

export function scopedIds(
  scope: string,
  saved: number[],
  recent: number[],
  history: RequestEntry[],
  folders: Folder[],
) {
  if (scope === 'recent') return [...recent].reverse()
  if (scope === 'downloads') return [...new Set(history.map((r) => r.id))].reverse()
  const folder = folders.find((f) => f.id === scope)
  return folder ? saved.filter((id) => folder.ids.includes(id)) : saved
}
