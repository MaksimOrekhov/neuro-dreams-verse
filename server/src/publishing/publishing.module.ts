import {
  Controller,
  Module,
  Get,
  Post,
  Param,
  Req,
  Res,
  ConflictException,
  Inject,
  ForbiddenException,
  NotFoundException,
  Header,
  HttpCode,
  ServiceUnavailableException,
  HttpException,
} from '@nestjs/common'
import { timingSafeEqual } from 'node:crypto'
import type { Request, Response } from 'express'
export class PreparationConflict extends ConflictException {
  constructor(readonly report: unknown) {
    super()
  }
}
const port = Symbol('sandbox')
type Adapter = {
  key: string
  execute: (action: string, id: string, input: unknown, key?: string) => Promise<unknown>
}

@Controller('api/v1/author/publications')
class AuthorController {
  constructor(@Inject(port) private readonly adapter: Adapter) {}
  private async run(req: Request, action: string, id = '', key?: string) {
    const expected = Buffer.from('Bearer ' + this.adapter.key)
    const actual = Buffer.from(req.headers.authorization ?? '')
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
      throw new ForbiddenException()
    if (id && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id))
      throw new NotFoundException()
    try {
      return await this.adapter.execute(action, id, key ? req : req.body, key)
    } catch (e) {
      if (e instanceof HttpException) throw e
      throw new ServiceUnavailableException()
    }
  }
  @Get(':id')
  @Header('Cache-Control', 'no-store')
  status(@Req() req: Request, @Param('id') id: string) {
    return this.run(req, 'status', id)
  }
  @Get(':id/inspect')
  @Header('Cache-Control', 'no-store')
  inspect(@Req() req: Request, @Param('id') id: string) {
    return this.run(req, 'inspect', id)
  }
  @Post(':id/stage/:key')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  stage(@Req() req: Request, @Param('id') id: string, @Param('key') key: string) {
    if (!/^[a-f0-9]{64}$/.test(key) || !req.is('image/webp')) throw new NotFoundException()
    return this.run(req, 'stage', id, key)
  }
  @Post('prepare')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async prepare(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    try {
      return await this.run(req, 'prepare')
    } catch (e) {
      if (!(e instanceof PreparationConflict)) throw e
      res.status(409)
      return { code: 'CONFLICT', retryable: false, summary: e.report }
    }
  }
  @Post(':id/:action')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  command(@Req() req: Request, @Param('id') id: string, @Param('action') action: string) {
    if (!['approve', 'cancel', 'commit', 'rollback'].includes(action)) throw new NotFoundException()
    return this.run(req, action, id)
  }
}

export function publishingModule(adapter: Adapter) {
  if (!/^[0-9a-f]{64}$/.test(adapter.key) || process.env.NODE_ENV === 'production')
    throw Error('Missing local author configuration')
  @Module({ controllers: [AuthorController], providers: [{ provide: port, useValue: adapter }] })
  class PublishingModule {}
  return PublishingModule
}
