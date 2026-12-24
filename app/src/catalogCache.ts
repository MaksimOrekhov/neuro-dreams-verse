export type RecordV1 = {
  version: 1
  source: string
  etag: string
  revision: string
  checked: number
  body: string
  checksum: string
}

// The transaction serializes competing tabs. Never replace a newer revision
// based on an older conditional response.
export async function cache(source: string, entry?: RecordV1, signal?: AbortSignal) {
  return new Promise<RecordV1 | undefined>((resolve, reject) => {
    const open = indexedDB.open('ndv.public', 1)
    let expired = false
    const timer = setTimeout(() => {
      expired = true
      resolve(undefined)
    }, 800)
    open.onupgradeneeded = () => open.result.createObjectStore('snapshots')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      try {
        if (expired || signal?.aborted) return resolve(undefined)
        const tx = db.transaction('snapshots', entry ? 'readwrite' : 'readonly')
        const store = tx.objectStore('snapshots')
        const read = store.get(source)
        read.onsuccess = () => {
          if (!entry || expired || signal?.aborted) return
          const old = read.result
          if (
            old?.version === 1 &&
            old.source === source &&
            typeof old.revision === 'string' &&
            /^[1-9]\d{0,18}$/.test(old.revision) &&
            BigInt(old.revision) > BigInt(entry.revision)
          )
            return
          store.put(entry, source)
        }
        tx.oncomplete = () => {
          clearTimeout(timer)
          resolve(read.result)
        }
        tx.onabort = () => reject(tx.error)
      } catch (error) {
        reject(error)
      } finally {
        db.close()
      }
    }
  }).catch(() => undefined)
}
