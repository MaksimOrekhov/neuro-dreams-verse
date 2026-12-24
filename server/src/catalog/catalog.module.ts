import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  Module,
  Req,
  Res,
  type DynamicModule,
} from '@nestjs/common'
import type { Request, Response } from 'express'
import type { Config } from '../bootstrap'
import { MediaModule } from '../media/media.module'
import { paths, slug, type Resource } from './contract'
import { CatalogRepository } from './repository'
import { CatalogService } from './service'

export function matches(header: string | undefined, tag: string) {
  if (!header) return false
  if (header.trim() === '*') return true
  // Commas inside quoted opaque tags are not list delimiters.
  return [...header.matchAll(/(?:^|,)\s*(?:W\/)?("[^"]*")\s*(?=,|$)/g)].some(
    (match) => match[1] === tag,
  )
}

@Controller()
class CatalogController {
  constructor(@Inject(CatalogService) private readonly service: CatalogService) {}
  @Get(paths.catalog)
  catalog(@Req() req: Request, @Res() res: Response) {
    return this.send('catalog', req, res)
  }
  @Get(paths.work)
  work(@Req() req: Request, @Res() res: Response) {
    return this.send('work', req, res)
  }
  @Get(paths.release)
  release(@Req() req: Request, @Res() res: Response) {
    return this.send('release', req, res)
  }
  private async send(resource: Resource, req: Request, res: Response) {
    const name = resource === 'catalog' ? '' : String(req.params.slug)
    if (
      req.originalUrl !== paths[resource].replace(':slug', name) ||
      (resource !== 'catalog' && !slug.safeParse(name).success)
    )
      throw new BadRequestException()
    const { json, tag } = await this.service.get(resource, name)
    res.setHeader('ETag', tag)
    res.setHeader('Cache-Control', 'public, no-cache, must-revalidate')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    if (matches(req.headers['if-none-match'], tag)) return res.status(304).end()
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    return res.status(200).end(json)
  }
}

@Module({})
export class CatalogModule {
  static register(config: Config): DynamicModule {
    return {
      module: CatalogModule,
      imports: [MediaModule.register(config)],
      controllers: [CatalogController],
      providers: [CatalogRepository, CatalogService],
    }
  }
}
