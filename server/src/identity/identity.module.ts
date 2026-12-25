import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpException,
  Inject,
  Module,
  Post,
  Req,
  Res,
  ServiceUnavailableException,
  type DynamicModule,
} from '@nestjs/common'
import type { Request, Response } from 'express'
import { Pool } from 'pg'
import { database, type Config } from '../bootstrap'
import { runtimeRole } from '../db/migrate'
import { StrictInput } from '../http/errors'
import {
  cookieName,
  credentials,
  empty,
  csrfHeader,
  lifetime,
  paths,
  type Credentials,
} from './contract'
import { Passwords, Budget } from './passwords'
import { digest, IdentityService } from './service'

export const originKey = Symbol('identity-origin')
const cookie = (secure: boolean) => (secure ? '__Host-' + cookieName : cookieName)
export function sessionKey(header: string | undefined, secure: boolean) {
  const prefix = cookie(secure) + '='
  const values = header
    ?.split(';')
    .map((v) => v.trim())
    .filter((v) => v.startsWith(prefix))
  if (!values?.length) return
  if (values.length !== 1) throw new BadRequestException()
  const token = values[0].slice(prefix.length)
  return /^[a-zA-Z0-9_-]{43}$/.test(token) ? digest(token) : undefined
}
export function setSession(res: Response, secure: boolean, token?: string) {
  res.cookie(cookie(secure), token ?? '', {
    httpOnly: true,
    sameSite: 'strict',
    secure,
    path: secure ? '/' : '/api/v1',
    // Use an unambiguous date in the past even with client/server clock skew.
    ...(token ? { maxAge: lifetime * 1000 } : { expires: new Date(1) }),
  })
}

export abstract class PrivateController {
  protected readonly secure: boolean
  constructor(private readonly origin: URL) {
    this.secure = origin.protocol === 'https:'
  }
  protected async handle(
    req: Request,
    res: Response,
    path: string,
    budget: Budget,
    work: (key?: string) => Promise<void>,
    read = path === paths.me,
  ) {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    if (req.originalUrl !== path || req.method !== (read ? 'GET' : 'POST'))
      throw new BadRequestException()
    if (
      req.socket.remoteAddress !== '127.0.0.1' ||
      req.headers.host !== this.origin.host ||
      (req.headers.origin !== undefined && req.headers.origin !== this.origin.origin) ||
      (req.headers['sec-fetch-site'] !== undefined &&
        req.headers['sec-fetch-site'] !== 'same-origin') ||
      (req.method === 'POST' && req.get(csrfHeader) !== '1')
    )
      throw new ForbiddenException()
    budget.take()
    try {
      await work(sessionKey(req.headers.cookie, this.secure))
    } catch (error) {
      if (error instanceof HttpException) throw error
      throw new ServiceUnavailableException()
    }
  }
}

@Controller()
class IdentityController extends PrivateController {
  private readonly expensive = new Budget(20)
  private readonly reads = new Budget(240)
  private readonly revocations = new Budget(60)
  constructor(
    @Inject(IdentityService) private readonly service: IdentityService,
    @Inject(originKey) origin: URL,
  ) {
    super(origin)
  }
  @Post(paths.register)
  register(
    @Req() req: Request,
    @Res() res: Response,
    @Body(new StrictInput(credentials)) input: Credentials,
  ) {
    return this.handle(req, res, paths.register, this.expensive, async () => {
      await this.service.register(input)
      res.status(202).end()
    })
  }
  @Post(paths.login)
  login(
    @Req() req: Request,
    @Res() res: Response,
    @Body(new StrictInput(credentials)) input: Credentials,
  ) {
    return this.handle(req, res, paths.login, this.expensive, async (key) => {
      const { username, token } = await this.service.login(input, key)
      setSession(res, this.secure, token)
      res.status(200).type('json').end(JSON.stringify({ username }))
    })
  }
  @Get(paths.me)
  me(@Req() req: Request, @Res() res: Response) {
    return this.handle(req, res, paths.me, this.reads, async (key) => {
      const { owner, ...viewer } = await this.service.me(key)
      res.setHeader('X-NDV-Owner', owner)
      res.status(200).type('json').end(JSON.stringify(viewer))
    })
  }
  @Post(paths.logout)
  logout(
    @Req() req: Request,
    @Res() res: Response,
    @Body(new StrictInput(empty)) _body: Record<string, never>,
  ) {
    return this.revoke(req, res, false)
  }
  @Post(paths.logoutAll)
  logoutAll(
    @Req() req: Request,
    @Res() res: Response,
    @Body(new StrictInput(empty)) _body: Record<string, never>,
  ) {
    return this.revoke(req, res, true)
  }
  private revoke(req: Request, res: Response, all: boolean) {
    return this.handle(
      req,
      res,
      all ? paths.logoutAll : paths.logout,
      this.revocations,
      async (key) => {
        await this.service.logout(key, all, req.get('X-NDV-Owner'))
        setSession(res, this.secure)
        res.status(204).end()
      },
    )
  }
}

@Module({})
export class IdentityModule {
  static register(config: Config): DynamicModule {
    const origin = new URL(config.origin)
    if (
      !config.identity ||
      config.bind !== '127.0.0.1' ||
      origin.hostname !== '127.0.0.1' ||
      !['http:', 'https:'].includes(origin.protocol) ||
      config.database.user !== runtimeRole(config.database.database ?? '')
    )
      throw Error('Invalid NDV_IDENTITY runtime')
    return {
      module: IdentityModule,
      controllers: [IdentityController],
      exports: [IdentityService, originKey],
      providers: [
        { provide: originKey, useValue: origin },
        {
          provide: Pool,
          useFactory: () => database({ ...config, database: { ...config.database, max: 2 } }),
        },
        { provide: Passwords, useFactory: () => Passwords.create() },
        { provide: Symbol.for('ndv.passwords'), useExisting: Passwords },
        IdentityService,
      ],
    }
  }
}
