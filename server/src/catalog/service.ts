import { Inject, NotFoundException, ServiceUnavailableException } from '@nestjs/common'
import { createHash } from 'node:crypto'
import { MediaAvailability } from '../media/media.module'
import { CatalogRepository } from './repository'
import { references, responses, type Resource } from './contract'

export function serialize(value: unknown) {
  return JSON.stringify(value)
}
export function etag(resource: Resource, json: string) {
  return (
    '"' +
    createHash('sha256')
      .update('v1/' + resource + '\n')
      .update(json)
      .digest('hex') +
    '"'
  )
}
function representation(resource: Resource, data: unknown) {
  const json = serialize(data)
  // Encode once per verified representation. Slow concurrent HTTP 200 readers
  // can share the same bytes instead of each queuing a full UTF-8 conversion.
  return { json: Buffer.from(json), tag: etag(resource, json) }
}
export function project(row: Awaited<ReturnType<CatalogRepository['current']>>) {
  const envelope = { schemaVersion: 1, revision: row.revision }
  const full = responses.catalog.parse({ ...envelope, catalog: row.manifest })
  const { works, releases } = full.catalog
  const files = references(full.catalog)
  const byWork = new Map(works.map((work) => [work.slug, work]))
  const byRelease = new Map(releases.map((release) => [release.slug, release]))
  return { full, envelope, files, byWork, byRelease }
}
function build(row: Awaited<ReturnType<CatalogRepository['current']>>) {
  const { full, envelope, files, byWork, byRelease } = project(row)
  const catalog = representation('catalog', full)
  const details = new Map<string, typeof catalog>()
  function resolve(resource: Resource, slug: string) {
    if (resource === 'catalog') return catalog
    const key = resource + '/' + slug
    const hit = details.get(key)
    if (hit) return hit
    const item = resource === 'work' ? byWork.get(slug) : byRelease.get(slug)
    if (!item) throw new NotFoundException()
    const response = representation(resource, { ...envelope, [resource]: item })
    details.set(key, response)
    return response
  }
  return { generation: row.generation, storageId: row.storage_id, files, resolve }
}

type Snapshot = ReturnType<typeof build>
export class CatalogService {
  private cached?: Snapshot
  private queued?: Promise<Snapshot>
  private previous: Promise<void> = Promise.resolve()
  constructor(
    @Inject(CatalogRepository) private readonly db: CatalogRepository,
    @Inject(MediaAvailability) private readonly media: MediaAvailability,
  ) {}
  private async checked(retry = this.db.atomicPublication): Promise<Snapshot> {
    try {
      const row = await this.db.current(this.cached?.generation)
      const snapshot = this.cached?.generation === row.generation ? this.cached : build(row)
      await this.media.verify(snapshot.storageId, snapshot.files)
      // Publication could have been revoked or replaced during filesystem I/O.
      const latest = await this.db.current(snapshot.generation)
      // A complete publication can replace another while verification is in flight.
      // Re-read once, still requiring a full media check and the original binding.
      if (
        retry &&
        latest.generation !== snapshot.generation &&
        latest.storage_id === snapshot.storageId
      )
        return this.checked(false)
      if (latest.generation !== snapshot.generation || latest.storage_id !== snapshot.storageId)
        throw new ServiceUnavailableException()
      this.cached = snapshot
      return snapshot
    } catch {
      this.cached = undefined
      throw new ServiceUnavailableException()
    }
  }
  async get(resource: Resource, slug: string) {
    // Coalesce only callers waiting BEFORE the first query. Late arrivals must
    // not reuse media checks that predate their request.
    if (!this.queued) {
      this.queued = this.previous
        .then(() => new Promise<void>((resolve) => setImmediate(resolve)))
        .then(() => {
          this.queued = undefined
          return this.checked()
        })
      this.previous = this.queued.then(
        () => {},
        () => {},
      )
    }
    return (await this.queued).resolve(resource, slug)
  }
}
