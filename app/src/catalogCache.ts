export type RecordV1 = {
  version: 1
  source: string
  etag: string
  revision: string
  checked: number
  body: string
  checksum: string
}

// IndexedDB clones objects on each read. A malformed object in a scalar
// field would otherwise look like a concurrent write forever.
function candidate(value: RecordV1 | undefined) {
  if (
    value?.version === 1 &&
    Number.isSafeInteger(value.checked) &&
    typeof value.source === 'string' &&
    typeof value.etag === 'string' &&
    typeof value.revision === 'string' &&
    typeof value.checksum === 'string' &&
    typeof value.body === 'string'
  )
    return value
}

// Compare all fields, including the body of an unreadable record. No digest
// or network await is allowed between the transaction's get and put.
export function sameRecord(a?: RecordV1, b?: RecordV1) {
  return (
    a === b ||
    (!!a &&
      !!b &&
      a.version === b.version &&
      a.source === b.source &&
      a.checked === b.checked &&
      a.etag === b.etag &&
      a.revision === b.revision &&
      a.checksum === b.checksum &&
      a.body === b.body)
  )
}

type Write = { createOnly?: boolean; expected?: RecordV1; entry: RecordV1; signal: AbortSignal }
export function cache(source: string, write?: Write) {
  return openCache('ndv.public', source, write)
}

export function desktopCache(source: string, write?: Write) {
  return openCache('ndv.desktop', source, write)
}

async function openCache(name: string, source: string, write?: Write) {
  return new Promise<{ record?: RecordV1; conflict: boolean }>((resolve, reject) => {
    const open = indexedDB.open(name, 1)
    let expired = false
    let tx: IDBTransaction | undefined
    function cancel() {
      cleanup()
      expired = true
      try {
        tx?.abort()
      } catch {
        /* Already committed. */
      }
      reject(Error('Cache unavailable'))
    }
    const timer = setTimeout(cancel, write?.createOnly ? 6000 : 800)
    const cleanup = () => {
      clearTimeout(timer)
      write?.signal.removeEventListener('abort', cancel)
    }
    write?.signal.addEventListener('abort', cancel, { once: true })
    open.onupgradeneeded = () => open.result.createObjectStore('snapshots')
    open.onerror = () => {
      cleanup()
      reject(open.error)
    }
    open.onsuccess = () => {
      const db = open.result
      try {
        if (expired || write?.signal.aborted) {
          cancel()
          return
        }
        tx = db.transaction('snapshots', write ? 'readwrite' : 'readonly')
        const store = tx.objectStore('snapshots')
        const read = store.get(source)
        let conflict = false
        read.onsuccess = () => {
          if (!write) return
          conflict = !sameRecord(candidate(read.result), write.expected)
          if (!conflict) {
            try {
              if (write.createOnly) store.add(write.entry, source)
              else store.put(write.entry, source)
            } catch {
              cancel()
            }
          }
        }
        tx.oncomplete = () => {
          cleanup()
          resolve({ record: candidate(read.result), conflict })
        }
        tx.onabort = () => {
          cleanup()
          reject(tx?.error)
        }
      } catch (error) {
        cleanup()
        reject(error)
      } finally {
        db.close()
      }
    }
  }).catch(() => undefined)
}
