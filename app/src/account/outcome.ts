import { explanation, type Conflict, type Operation, type Library, type Receipt } from './model.ts'

export const refusals = {
  INVALID: 'The server could not accept this change. Check the details or discard it.',
  DENIED: 'This account cannot make that change.',
  MISSING: 'This action is unavailable on the server.',
  LARGE: 'This change is too large. Discard it and try smaller groups.',
  FORMAT: 'The server does not support this change format.',
}
export type Refusal = keyof typeof refusals
const codes: Partial<Record<number, Refusal>> = {
  400: 'INVALID',
  403: 'DENIED',
  404: 'MISSING',
  413: 'LARGE',
  415: 'FORMAT',
  422: 'INVALID',
}
export function classify(status: number, write: boolean) {
  if (status === 401) return 'recheck'
  if (status === 200) return write ? 'receipt' : 'library'
  if (write && status === 409) return 'conflict'
  if (write && codes[status]) return codes[status]
  if (status === 429) return 'limited'
  return write ? 'unknown' : 'unavailable'
}
export function delay(header: string | null, now = Date.now()) {
  if (!header) return 0
  const ms = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - now
  return Number.isFinite(ms) ? Math.max(0, ms) : 0
}
const revision = (v: unknown) =>
  typeof v === 'string' && /^(0|[1-9]\d{0,18})$/.test(v) && BigInt(v) <= 9223372036854775807n
const uuid = (v: unknown) =>
  typeof v === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(v)
const ids = (v: unknown) =>
  Array.isArray(v) &&
  v.every((i) => Number.isSafeInteger(i) && i >= 0) &&
  new Set(v).size === v.length
export function snapshotValid(s: Library) {
  if (
    !revision(s?.revision) ||
    Object.keys(s).length !== 4 ||
    !ids(s.saved) ||
    !Array.isArray(s.bookmarks) ||
    !s.bookmarks.every((v) => typeof v === 'string' && v.length) ||
    !Array.isArray(s.folders)
  )
    return false
  const saved = new Set(s.saved)
  return (
    new Set(s.folders.map((f) => f?.id)).size === s.folders.length &&
    new Set(s.bookmarks).size === s.bookmarks.length &&
    s.folders.every(
      (f) =>
        uuid(f?.id) &&
        typeof f.name === 'string' &&
        f.name.trim() &&
        ids(f.ids) &&
        f.ids.every((i) => saved.has(i)),
    )
  )
}
export function conflictValid(c: Conflict) {
  return (
    revision(c?.currentRevision) &&
    !('saved' in c) &&
    !('refused' in c) &&
    typeof c.reason === 'string' &&
    Object.hasOwn(explanation, c.reason) &&
    (c.independent === undefined ||
      (typeof c.independent === 'boolean' && c.reason === 'STALE_REVISION'))
  )
}
export function receiptValid(r: Receipt, item: Operation) {
  if (
    r?.operationId !== item.operationId ||
    'reason' in r ||
    'saved' in r ||
    'refused' in r ||
    typeof r.changed !== 'boolean' ||
    !revision(r.revision) ||
    r.revision !== String(BigInt(item.expectedRevision) + (r.changed ? 1n : 0n))
  )
    return false
  if (item.command.type === 'createFolder')
    return (
      r.changed &&
      uuid(r.folderId) &&
      (!item.command.folderId || item.command.folderId === r.folderId)
    )
  if (item.command.type === 'undo')
    return Array.isArray(r.undo?.restored) && Array.isArray(r.undo?.skipped)
  return r.undo === undefined && r.folderId === undefined
}
