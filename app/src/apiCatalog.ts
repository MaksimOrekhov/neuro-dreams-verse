import type { operations } from './generated/api'
import { cache, sameRecord, type RecordV1 } from './catalogCache.ts'
import { prepare, publication, refreshing, degraded, epoch } from './snapshot.ts'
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
      'slug title theme publishedAt id alt tags characterId tint portrait landscape palette light hair content variants',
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
    fields(
      release,
      'slug title theme themes publishedAt id number description swatches cover members',
    )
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
async function restore(source: string, record?: RecordV1): Promise<Verified | undefined> {
  try {
    if (
      !record ||
      record.version !== 1 ||
      record.source !== source ||
      !Number.isSafeInteger(record.checked) ||
      record.checked <= 0 ||
      typeof record.body !== 'string' ||
      typeof record.etag !== 'string' ||
      !/^"[!#-~]+"$/.test(record.etag) ||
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
  let rollback: { body: string; etag: string } | undefined
  for (const candidate of [prior, undefined]) {
    const res = await fetch(path, {
      signal,
      cache: 'no-store',
      redirect: 'error',
      headers: candidate ? { 'If-None-Match': candidate.record.etag } : {},
    })
    signal.throwIfAborted()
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
      !/^"[!#-~]+"$/.test(etag)
    )
      throw Error('Unavailable')
    const body = await res.text()
    const parsed = parsePublic(body)
    if (prior && prior.record.etag === etag && prior.record.body !== body)
      throw Error('Conflicting validator')
    if (rollback && (rollback.body !== body || rollback.etag !== etag))
      throw Error('Inconsistent rollback')
    if (prior && BigInt(parsed.revision) < BigInt(prior.revision) && !rollback) {
      rollback = { body, etag }
      continue
    }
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

async function usableMedia(data: Verified, signal: AbortSignal) {
  const works = data.value.artworks
  const indices = new Set([0, Math.floor(works.length / 2), works.length - 1])
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(1800)])
  const results = await Promise.all(
    [...indices].map(async (index) => {
      try {
        const response = await fetch(works[index].variants.thumb.url, {
          // Immutable browser hits can outlive a stopped backend.
          cache: 'reload',
          signal: deadline,
          redirect: 'error',
        })
        return (
          response.ok &&
          response.headers.get('content-type')?.startsWith('image/webp') &&
          (await response.blob()).size > 0
        )
      } catch {
        return false
      }
    }),
  )
  return results.filter(Boolean).length >= Math.ceil(results.length / 2)
}

export function apiProvider(source: string, timeout = 5000) {
  let current: Verified | undefined
  let operation: AbortController | undefined
  let seeding: AbortController | undefined
  let disposed = false
  let mediaFailed = false
  const failures = new Set<string>()
  function fallback() {
    mediaFailed = true
    degraded.value = true
    if (publication.value) {
      publication.value = undefined
      epoch.value++
    }
  }
  function unavailable(url: string, connected?: Set<string>) {
    if (disposed || !current || publication.value !== current.value) return
    const id = Number(url.split('/').at(-1)?.split('-')[0])
    const item = current.value.byId.get(id)
    if (!item || (item.src !== url && item.variants.thumb.url !== url)) return
    degraded.value = true
    if (item.variants.thumb.url === url) {
      if (connected)
        for (const failed of failures) if (!connected.has(failed)) failures.delete(failed)
      failures.add(url)
      if (failures.size >= 3) fallback()
    }
  }
  function publish(data: Verified) {
    if (current?.record.body === data.record.body) data.value = current.value
    if (publication.value !== data.value) {
      failures.clear()
      publication.value = data.value
      epoch.value++
    }
    current = data
    mediaFailed = false
  }
  async function refresh(onValidated?: () => void) {
    if (disposed) return
    seeding?.abort()
    operation?.abort()
    const job = (operation = new AbortController())
    const active = () => operation === job && !disposed
    refreshing.value = true
    let prior = current
    try {
      const baseline = await cache(source)
      if (!active()) return
      if (baseline && !sameRecord(baseline.record, current?.record))
        prior = (await restore(source, baseline.record)) ?? current
      if (!active()) return
      const signal = AbortSignal.any([job.signal, AbortSignal.timeout(timeout)])
      const result = await requestCatalog(source, prior, signal)
      signal.throwIfAborted()
      if (!active()) return
      if (!baseline && result.record.checksum) {
        // Slow first open. Seed in the background without replacing an unseen
        // record or holding up the gallery. The next refresh cancels this write.
        seeding = job
        void cache(source, { createOnly: true, entry: result.record, signal: job.signal }).finally(
          () => {
            if (seeding === job) seeding = undefined
          },
        )
      }
      if (baseline && result.record.checksum) {
        const write = await cache(source, {
          expected: baseline.record,
          entry: result.record,
          signal: job.signal,
        })
        if (!active()) return
        if (write?.conflict) {
          const winner = await restore(source, write.record)
          if (!active()) return
          if (
            winner &&
            (winner.record.body !== result.record.body || winner.record.etag !== result.record.etag)
          ) {
            prior = winner
            throw Error('Concurrent publication')
          }
        }
      }
      if (mediaFailed && !(await usableMedia(result, job.signal))) return
      if (!active()) return
      publish(result)
      degraded.value = false
      onValidated?.()
    } catch {
      if (!active()) return
      degraded.value = true
      if (prior && !mediaFailed) {
        const usable = await usableMedia(prior, job.signal)
        if (!active()) return
        if (usable) publish(prior)
        else fallback()
      }
    } finally {
      if (active()) {
        operation = undefined
        refreshing.value = false
      }
    }
  }
  return {
    refresh,
    unavailable,
    available(url: string) {
      failures.delete(url)
    },
    dispose() {
      disposed = true
      seeding?.abort()
      operation?.abort()
      refreshing.value = false
    },
  }
}
