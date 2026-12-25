import type { Command, Conflict, Guest, Library, Operation } from './model'
export type Entry = Operation & {
  owner: string
  after?: string
  attempts: number
  state: 'queued' | 'sending' | 'blocked'
  reason?: Conflict['reason']
  importId?: string
}
export type Journal = {
  owner: string
  queue: Entry[]
  decision?: string
  merged?: string
  importing?: { id: string; fingerprint: string }
  last?: number
  aliases: Record<string, string>
}
export const maxEntries = 256
export const limit = 2 * 1024 * 1024
export function checkSize(value: Journal) {
  if (
    value.queue.length > maxEntries ||
    new TextEncoder().encode(JSON.stringify(value)).length > limit
  )
    throw Error('Queue full. Sync pending changes before adding more.')
}
export function enqueue(d: Journal, commands: Command[], revision: string, importId?: string) {
  const entries: Entry[] = []
  for (const command of commands) {
    const previous = entries.at(-1) ?? d.queue.at(-1)
    entries.push({
      owner: d.owner,
      operationId: crypto.randomUUID(),
      expectedRevision: revision,
      command,
      state: 'queued',
      after: previous?.operationId,
      attempts: 0,
      importId,
    })
  }
  d.queue.push(...entries)
  checkSize(d)
  return entries
}
export function replaceHead(d: Journal, revision: string, command: Command) {
  const old = d.queue[0]
  const operationId = crypto.randomUUID()
  d.queue[0] = {
    owner: d.owner,
    operationId,
    expectedRevision: revision,
    command,
    state: 'queued',
    attempts: 0,
    importId: old.importId,
  }
  for (const entry of d.queue) {
    if (entry.after === old.operationId) entry.after = operationId
    if (entry.command.type === 'undo' && entry.command.target === old.operationId)
      entry.command.target = operationId
  }
  for (const key of Object.keys(d.aliases))
    if (d.aliases[key] === old.operationId) d.aliases[key] = operationId
  d.aliases[old.operationId] = operationId
}
export async function fingerprint(input: unknown) {
  const hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(input)),
  )
  return Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('')
}
export const storageError =
  'Local storage needs attention. Allow browser storage or free space, then retry. Pending changes are kept.'
export function openJournal(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('ndv-account-v1', 1)
    let expired = false
    const timer = setTimeout(() => {
      expired = true
      reject(Error(storageError))
    }, 4000)
    request.onupgradeneeded = () => request.result.createObjectStore('records')
    request.onerror = () => {
      clearTimeout(timer)
      reject(Error(storageError))
    }
    request.onsuccess = () => {
      clearTimeout(timer)
      const db = request.result
      if (expired) return db.close()
      db.onversionchange = () => db.close()
      resolve(db)
    }
  })
}
type Data = { log: Journal; cache: Library; backup: Guest }
export function records(db: IDBDatabase, owner: string) {
  const key = (kind: keyof Data) => owner + ':' + kind
  async function read<K extends keyof Data>(kind: K): Promise<Data[K] | undefined> {
    const raw = await new Promise<{ value: Data[K]; checksum: string } | undefined>(
      (resolve, reject) => {
        const req = db.transaction('records').objectStore('records').get(key(kind))
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(Error(storageError))
      },
    )
    if (raw === undefined) return
    if (!raw?.value || raw.checksum !== (await fingerprint([owner, kind, raw.value])))
      throw Error(
        'Damaged account data. Keep this browser profile for recovery and retry on another device.',
      )
    return raw.value
  }
  async function write(values: Partial<Data>) {
    const rows = await Promise.all(
      (Object.keys(values) as (keyof Data)[]).map(async (kind) => {
        const value = values[kind]
        return { kind, value, checksum: await fingerprint([owner, kind, value]) }
      }),
    )
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('records', 'readwrite')
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(Error(storageError))
      try {
        for (const { kind, ...row } of rows) {
          if (row.value === undefined) tx.objectStore('records').delete(key(kind))
          else tx.objectStore('records').put(row, key(kind))
        }
      } catch {
        tx.abort()
      }
    })
  }
  async function log(): Promise<Journal> {
    const data = (await read('log')) ?? { owner, queue: [], aliases: {} }
    if (
      data.owner !== owner ||
      !Array.isArray(data.queue) ||
      data.queue.some((e) => e.owner !== owner)
    )
      throw Error(storageError)
    checkSize(data)
    return data
  }
  return { read, write, log }
}
