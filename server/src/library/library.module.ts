import {
  Body,
  Controller,
  Get,
  Inject,
  Module,
  Post,
  Req,
  Res,
  type DynamicModule,
} from '@nestjs/common'
import type { Request, Response } from 'express'
import type { Config } from '../bootstrap'
import { StrictInput } from '../http/errors'
import { IdentityModule, PrivateController, originKey } from '../identity/identity.module'
import { Budget } from '../identity/passwords'
import { libraryPath, operationsPath, operation, type Operation } from './contract'
import { LibraryService } from './service'

@Controller()
class LibraryController extends PrivateController {
  private readonly reads = new Budget(240)
  private readonly writes = new Budget(180)
  constructor(
    @Inject(originKey) origin: URL,
    @Inject(LibraryService) private readonly service: LibraryService,
  ) {
    super(origin)
  }
  @Get(libraryPath)
  read(@Req() req: Request, @Res() res: Response) {
    return this.handle(
      req,
      res,
      libraryPath,
      this.reads,
      async (key) => {
        res
          .status(200)
          .type('json')
          .end(JSON.stringify(await this.service.read(key, req.get('X-NDV-Owner'))))
      },
      true,
    )
  }
  @Post(operationsPath)
  write(
    @Req() req: Request,
    @Res() res: Response,
    @Body(new StrictInput(operation)) body: Operation,
  ) {
    return this.handle(req, res, operationsPath, this.writes, async (key) => {
      const result = await this.service.apply(key, body, req.get('X-NDV-Owner'))
      if ('reason' in result) {
        res.status(409).json({
          code: 'CONFLICT',
          requestId: res.getHeader('X-Request-Id'),
          retryable: false,
          fields: [],
          ...result,
        })
        return
      }
      res.status(200).type('json').end(JSON.stringify(result))
    })
  }
}

@Module({})
export class LibraryModule {
  static register(config: Config): DynamicModule {
    return {
      module: LibraryModule,
      imports: [IdentityModule.register(config)],
      providers: [LibraryService],
      controllers: [LibraryController],
    }
  }
}
