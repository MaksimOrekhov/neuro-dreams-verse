import { Inject, ServiceUnavailableException } from '@nestjs/common'
import { Storage } from '../operations/operations.module'

type Publication = { generation: string; revision: string; storage_id: string; manifest: unknown }

export class CatalogRepository {
  constructor(@Inject(Storage) private readonly storage: Storage) {}
  get atomicPublication() {
    return this.storage.config.publicationSandbox === true
  }
  async current(cached?: string) {
    // One MVCC statement. Don't fetch or detoast the JSON on a cache hit.
    const result = await this.storage.pool.query<Publication>(
      `select p.generation,p.revision_id::text as revision,p.storage_id,
    case when p.generation is distinct from $1::uuid then p.manifest end as manifest
    from public.catalog_publication p
    join public.media_binding b using(revision_id,storage_id)
    join public.catalog_revisions r on r.id=p.revision_id and r.active`,
      [cached ?? null],
    )
    if (result.rowCount !== 1) throw new ServiceUnavailableException()
    return result.rows[0]
  }
}
