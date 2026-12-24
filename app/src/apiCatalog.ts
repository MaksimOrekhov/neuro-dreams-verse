import type { operations } from './generated/api'
import { cache, type RecordV1 } from './catalogCache.ts'
import { prepare, publication, refreshing, degraded, epoch, snapshot } from './snapshot.ts'
import { roles } from './content/schema.ts'
type ResponseBody = operations['getCatalog']['responses'][200]['content']['application/json']
const path = '/api/v1/catalog'
function fields(value: object, allowed: string) {
  const names = allowed.split(' ')
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !names.includes(k))
  )
    throw Error('Unexpected public field')
}
function positive(value: number) {
  if (!Number.isInteger(value) || value < 1 || value > 2147483647) throw Error('Invalid integer')
}
export function parsePublic(body: string) {
  const start = performance.now()
  const data: ResponseBody = JSON.parse(body)
  fields(data, 'schemaVersion revision catalog')
  if (
    data.schemaVersion !== 1 ||
    typeof data.revision !== 'string' ||
    !/^[1-9]\d{0,18}$/.test(data.revision) ||
    BigInt(data.revision) > 9223372036854775807n
  )
    throw Error('Invalid revision')
  const { catalog } = data
  fields(catalog, 'version home works releases')
  fields(catalog.home, 'latestCount collections featured')
  positive(catalog.home.latestCount)
  for (const placement of catalog.home.featured) fields(placement, 'work release')
  const signatures = new Map<string, string>()
  for (const work of catalog.works) {
    fields(
      work,
      'slug title theme publishedAt id alt tags characterId tint portrait landscape palette light hair variants',
    )
    fields(work.variants, 'thumb preview download')
    for (const role of roles) {
      const file = work.variants[role]
      fields(file, 'url version format width height bytes')
      for (const v of [file.version, file.width, file.height, file.bytes]) positive(v)
      if (file.bytes > 64 * 1024 * 1024) throw Error('Invalid size')
      const key = file.url.slice(-69)
      const sig = [file.width, file.height, file.bytes].join('/')
      if (signatures.has(key) && signatures.get(key) !== sig) throw Error('Conflicting media')
      signatures.set(key, sig)
    }
  }
  for (const release of catalog.releases) {
    fields(release, 'slug title theme publishedAt id number description swatches cover members')
    positive(release.number)
  }
  if ([...catalog.works, ...catalog.releases].some((entry) => entry.publishedAt.startsWith('0000')))
    throw Error('Invalid date')
  const validation = performance.now() - start
  performance.clearMarks('catalog-validation')
  performance.mark('catalog-validation', { detail: validation })
  const value = prepare(catalog, 'api')
  return { revision: data.revision, value, validation }
}
async function checksum(body: string, etag: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(etag + '\n' + body))
  return Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('')
}
type Verified = ReturnType<typeof parsePublic> & { record: RecordV1 }
async function restore(source: string): Promise<Verified | undefined> {
  try {
    const record = await cache(source)
    if (
      !record ||
      record.version !== 1 ||
      record.source !== source ||
      !Number.isSafeInteger(record.checked) ||
      record.checked <= 0 ||
      typeof record.body !== 'string' ||
      typeof record.etag !== 'string' ||
      !/^"[^"\r\n]+"$/.test(record.etag) ||
      record.checksum !== (await checksum(record.body, record.etag))
    )
      return
    const parsed = parsePublic(record.body)
    if (parsed.revision === record.revision) return { ...parsed, record }
  } catch {
    /* Ignore an unreadable or incompatible cache. */
  }
}

export async function requestCatalog(
  source: string,
  prior: Verified | undefined,
  signal: AbortSignal,
): Promise<Verified> {
  for (const candidate of [prior, undefined]) {
    const res = await fetch(path, {
      signal,
      cache: 'no-store',
      redirect: 'error',
      headers: candidate ? { 'If-None-Match': candidate.record.etag } : {},
    })
    const etag = res.headers.get('etag')
    if (res.status === 304) {
      if (candidate && (!etag || etag === candidate.record.etag))
        return { ...candidate, record: { ...candidate.record, checked: Date.now() } }
      continue
    }
    if (
      res.status !== 200 ||
      !/^application\/json(?:\s*;|$)/i.test(res.headers.get('content-type') ?? '') ||
      !etag ||
      !/^"[^"\r\n]+"$/.test(etag)
    )
      throw Error('Unavailable')
    const body = await res.text()
    const parsed = parsePublic(body)
    if (prior && prior.record.etag === etag && prior.record.body !== body)
      throw Error('Conflicting validator')
    if (prior && BigInt(parsed.revision) < BigInt(prior.revision)) throw Error('Older revision')
    return {
      ...parsed,
      record: {
        source,
        body,
        etag,
        revision: parsed.revision,
        checked: Date.now(),
        version: 1,
        checksum: await checksum(body, etag).catch(() => ''),
      },
    }
  }
  throw Error('Missing representation')
}

export function apiProvider(source: string, timeout = 5000) {
  let current: Verified | undefined
  let operation: AbortController | undefined
  let disposed = false
  let broken = false
  function unavailable() {
    if (snapshot.value.mode === 'api') {
      broken = true
      degraded.value = true
    }
  }
  async function refresh() {
    if (disposed) return
    operation?.abort()
    const job = (operation = new AbortController())
    const active = () => operation === job && !disposed
    refreshing.value = true
    let prior = current
    try {
      prior ??= await restore(source)
      if (!active()) return
      const result = await requestCatalog(
        source,
        prior,
        AbortSignal.any([job.signal, AbortSignal.timeout(timeout)]),
      )
      if (!active()) return
      if (broken || current?.record.etag !== result.record.etag) {
        publication.value = result.value
        epoch.value++
      }
      broken = false
      current = result
      degraded.value = false
      if (result.record.checksum) void cache(source, result.record, job.signal)
    } catch {
      if (!active()) return
      degraded.value = true
      if (!publication.value && prior) {
        // A JSON cache alone cannot render the gallery after a server shutdown.
        try {
          const probe = await fetch(prior.value.artworks[0].variants.thumb.url, {
            method: 'HEAD',
            cache: 'no-store',
            signal: AbortSignal.any([job.signal, AbortSignal.timeout(1200)]),
          })
          if (active() && probe.ok && probe.headers.get('content-type')?.startsWith('image/webp')) {
            publication.value = prior.value
            current = prior
          }
        } catch {
          /* Use the complete bundled gallery. */
        }
      }
    } finally {
      if (active()) refreshing.value = false
    }
  }
  return {
    refresh,
    unavailable,
    dispose() {
      disposed = true
      operation?.abort()
      refreshing.value = false
    },
  }
}
