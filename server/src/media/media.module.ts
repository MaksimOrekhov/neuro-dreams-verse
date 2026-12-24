import { Controller, Get, Head, Inject, Module, Req, Res, type DynamicModule } from '@nestjs/common'
import type { Request, Response } from 'express'
import { pipeline } from 'node:stream/promises'
import type { Config } from '../bootstrap'
import { OperationsModule, Storage } from '../operations/operations.module'
import { fail } from '../http/errors'
import { LocalStorage } from './local'
import { assertIdentity, Missing, IntegrityError, type ObjectInfo, type Reader } from './storage'
import { mediaPath, parseName } from './url'

const reader = Symbol('reader')
export class MediaAvailability {
  constructor(@Inject(reader) private readonly store: Reader) {}
  async verify(storageId: string, files: readonly ObjectInfo[]) {
    await assertIdentity(this.store, storageId)
    // Bound open descriptors even for a large release.
    for (let start = 0; start < files.length; start += 4) {
      const results = await Promise.allSettled(
        files.slice(start, start + 4).map((file) => this.store.verify(file)),
      )
      if (results.some((result) => result.status === 'rejected')) throw new IntegrityError()
    }
    await assertIdentity(this.store, storageId)
  }
}

@Controller()
class MediaController {
  constructor(
    @Inject(Storage) private readonly database: Storage,
    @Inject(reader) private readonly store: Reader,
  ) {}
  @Head(mediaPath + ':name')
  head(@Req() req: Request, @Res() res: Response) {
    return this.get(req, res)
  }

  @Get(mediaPath + ':name')
  async get(@Req() req: Request, @Res() res: Response) {
    const controller = new AbortController()
    const { signal } = controller
    res.once('close', () => controller.abort())
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    try {
      const ref = parseName(req.originalUrl.slice(mediaPath.length))
      if (!ref || !req.originalUrl.startsWith(mediaPath)) return fail(res, 404)
      const { work, role, version, sha256 } = ref
      const result = await this.database.pool.query<{ bytes: string; storage_id: string | null }>(
        `select bytes,storage_id from published_media left join media_binding using(revision_id) join asset_versions using(work_id,role,version)
 join media_files using(object_key)
 where work_id=$1 and role=$2 and version=$3 and sha256=$4`,
        [work, role, version, sha256],
      )
      if (!result.rows.length) return fail(res, 404)
      const id = result.rows[0].storage_id
      if (!id) return fail(res, 503)
      await assertIdentity(this.store, id)
      const file = { sha256, bytes: Number(result.rows[0].bytes) }
      const tag = '"' + sha256 + '"'
      const cached = req.headers['if-none-match']
        ?.split(',')
        .some((t) => ['*', tag, 'W/' + tag].includes(t.trim()))
      signal.throwIfAborted()
      const stream =
        cached || req.method === 'HEAD' ? undefined : await this.store.read(file, signal)
      if (!stream) await this.store.verify(file, signal)
      try {
        await assertIdentity(this.store, id)
      } catch (error) {
        stream?.destroy()
        throw error
      }
      if (signal.aborted) {
        stream?.destroy()
        return
      }
      res.setHeader('ETag', tag)
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
      if (cached) return res.status(304).end()
      res.setHeader('Content-Type', 'image/webp')
      res.setHeader('Content-Length', file.bytes)
      if (!stream) return res.end()
      await pipeline(stream, res, { signal })
    } catch (error) {
      if (signal.aborted || res.destroyed) return
      if (res.headersSent) return res.destroy()
      return fail(res, error instanceof Missing || error instanceof IntegrityError ? 404 : 503)
    }
  }
}

@Module({})
export class MediaModule {
  static register(config: Config): DynamicModule {
    return {
      module: MediaModule,
      imports: [OperationsModule.register(config)],
      controllers: [MediaController],
      exports: [OperationsModule, MediaAvailability],
      providers: [MediaAvailability, { provide: reader, useValue: new LocalStorage(config.media) }],
    }
  }
}
