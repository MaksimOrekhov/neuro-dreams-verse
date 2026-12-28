import { Controller, Get, Head, Inject, Req, Res } from '@nestjs/common'
import { createHash } from 'node:crypto'
import type { Request, Response } from 'express'
import { Storage } from '../operations/operations.module'
import { matches } from '../http/matches'
import { fail } from '../http/errors'
import { desktopName, desktopPath, verifyDesktop } from './desktop'

const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

@Controller()
export class DesktopController {
  constructor(@Inject(Storage) private readonly database: Storage) {}

  @Get(desktopPath + 'catalog')
  async catalog(@Req() req: Request, @Res() res: Response) {
    if (req.originalUrl !== desktopPath + 'catalog') return fail(res, 400)
    try {
      // SHA-256 is constrained on write. Check presence and length in one MVCC
      // statement without detoasting every original on conditional reads.
      const { rows } = await this.database.pool.query<{
        revision: string
        snapshot: unknown
        assets: Record<string, number>
      }>(`
        SELECT revision::text, snapshot, (
          SELECT coalesce(jsonb_object_agg('media/' || sha256 || '.' || format,
            octet_length(bytes)), '{}'::jsonb)
          FROM desktop_media
        ) AS assets FROM desktop_publication`)
      if (!rows.length) return fail(res, 404)
      const body = Buffer.from(JSON.stringify(verifyDesktop(rows[0])))
      const tag = '"' + sha(body) + '"'
      res.setHeader('ETag', tag)
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Cache-Control', 'public, no-cache, must-revalidate')
      if (matches(req.headers['if-none-match'], tag)) return res.status(304).end()
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      return res.status(200).end(body)
    } catch {
      return fail(res, 503)
    }
  }

  @Head(desktopPath + 'media/:name')
  head(@Req() req: Request, @Res() res: Response) {
    return this.media(req, res)
  }

  @Get(desktopPath + 'media/:name')
  async media(@Req() req: Request, @Res() res: Response) {
    const name = String(req.params.name)
    const parsed = desktopName.exec(name)
    if (!parsed || req.originalUrl !== desktopPath + 'media/' + name) return fail(res, 404)
    const [, digest, format] = parsed
    try {
      const { rows } = await this.database.pool.query<{ bytes: Buffer }>(
        'SELECT bytes FROM desktop_media WHERE sha256=$1 AND format=$2',
        [digest, format],
      )
      if (!rows.length) return fail(res, 404)
      const { bytes } = rows[0]
      if (sha(bytes) !== digest) return fail(res, 503)
      const tag = '"' + digest + '"'
      res.setHeader('ETag', tag)
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      if (matches(req.headers['if-none-match'], tag)) return res.status(304).end()
      res.setHeader('Content-Type', 'image/' + format)
      res.setHeader('Content-Length', bytes.length)
      return res.status(200).end(req.method === 'HEAD' ? undefined : bytes)
    } catch {
      return fail(res, 503)
    }
  }
}
