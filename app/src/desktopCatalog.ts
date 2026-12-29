import { desktopCache as cache, type RecordV1 } from './catalogCache.ts'
import { desktopEnabled } from './content/channels.ts'
import { live } from './content/live.ts'
import { validateDesktopCatalog, type DesktopEdition } from './desktopContract.ts'

export type DesktopSnapshot = { schemaVersion: 1; revision: string; editions: DesktopEdition[] }

export function parseDesktop(body: string, mobile = live): DesktopSnapshot {
  const snapshot = JSON.parse(body)
  if (
    snapshot?.schemaVersion !== 1 ||
    Object.keys(snapshot).length !== 3 ||
    typeof snapshot.revision !== 'string' ||
    !/^[1-9]\d{0,18}$/.test(snapshot.revision) ||
    BigInt(snapshot.revision) > 9223372036854775807n
  )
    throw Error('Invalid Desktop snapshot')
  validateDesktopCatalog(mobile, snapshot.editions, { sharedMedia: true })
  return snapshot
}

async function digest(body: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body))
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('')
}

// Only call on explicit Desktop access. No shared publication ref, cache key,
// startup fetch, or media preload with the Mobile provider.
export async function loadDesktop({
  mode,
  base,
  signal,
  enabled = desktopEnabled(),
  mobile = live,
  store = cache,
  request = fetch,
}: {
  mode: 'api' | 'static'
  base: string
  signal: AbortSignal
  enabled?: boolean
  mobile?: typeof live
  store?: typeof cache
  request?: typeof fetch
}) {
  if (!enabled) return
  signal.throwIfAborted()
  // Production Pages is static. Keep API discovery in origin and test builds only.
  const path =
    import.meta.env?.MODE === 'production' || mode === 'static'
      ? 'desktop/catalog.json'
      : '/api/v1/desktop/catalog'
  const url = new URL(path, base).href
  const source =
    'desktop:v1:' +
    url +
    (mode === 'api' ? ':' + (import.meta.env?.VITE_CATALOG_SOURCE ?? 'local') : '')
  function result(snapshot: DesktopSnapshot, stale: boolean) {
    return { snapshot, stale, mediaUrl: (file: { path: string }) => new URL(file.path, url).href }
  }
  async function verify(record?: RecordV1) {
    if (
      !record ||
      record.version !== 1 ||
      record.source !== source ||
      !Number.isSafeInteger(record.checked)
    )
      return
    if (record.checksum !== (await digest(record.etag + '\n' + record.body))) return
    try {
      const snapshot = parseDesktop(record.body, mobile)
      if (snapshot.revision === record.revision) return snapshot
    } catch {
      /* Ignore corrupted or incompatible entries, never overwrite Mobile. */
    }
  }
  const persistent = !!globalThis.crypto?.subtle
  const prior = persistent ? (await store(source))?.record : undefined
  const saved = await verify(prior)
  const etag = saved && prior?.etag
  try {
    const response = await request(url, {
      signal,
      cache: 'no-store',
      redirect: 'error',
      headers: etag ? { 'If-None-Match': etag } : {},
    })
    const tag = response.headers.get('etag') ?? ''
    signal.throwIfAborted()
    if (response.status === 304 && saved && etag && (!tag || tag === etag)) {
      const current = await verify((await store(source))?.record)
      signal.throwIfAborted()
      return result(
        current && BigInt(current.revision) > BigInt(saved.revision) ? current : saved,
        false,
      )
    }
    if (
      response.status !== 200 ||
      !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') ?? '')
    )
      throw Error('Desktop unavailable')
    const body = await response.text()
    if (mode === 'api' && tag !== '"' + (await digest(body)) + '"')
      throw Error('Invalid Desktop ETag')
    const snapshot = parseDesktop(body, mobile)
    if (
      saved &&
      (BigInt(snapshot.revision) < BigInt(saved.revision) ||
        (snapshot.revision === saved.revision && body !== prior?.body))
    )
      throw Error('Stale or conflicting Desktop revision')
    if (!persistent) return result(snapshot, false)
    const entry: RecordV1 = {
      source,
      version: 1,
      body,
      revision: snapshot.revision,
      etag: tag,
      checked: Date.now(),
      checksum: await digest(tag + '\n' + body),
    }
    signal.throwIfAborted()
    let expected = prior
    for (let n = 0; n < 4; n++) {
      const write = await store(source, { entry, expected, signal })
      signal.throwIfAborted()
      if (!write?.conflict) return result(snapshot, false)
      expected = write.record
      const newer = await verify(expected)
      signal.throwIfAborted()
      if (newer && BigInt(newer.revision) >= BigInt(snapshot.revision)) return result(newer, false)
    }
    return result(snapshot, false)
  } catch (error) {
    signal.throwIfAborted()
    const current = persistent ? await verify((await store(source))?.record) : undefined
    signal.throwIfAborted()
    if (current && (!saved || BigInt(current.revision) >= BigInt(saved.revision)))
      return result(current, true)
    if (saved) return result(saved, true)
    throw error
  }
}
