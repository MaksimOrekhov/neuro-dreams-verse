import 'reflect-metadata'
import { Module, type Type } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import type { Config } from './bootstrap'
import { HttpErrors } from './http/errors'
import { transport, type AccessLog } from './http/transport'
import { OperationsModule } from './operations/operations.module'
import { PublicApiModule } from './public/public.module'

export async function createApplication(config: Config, log: AccessLog, extraModules: Type[] = []) {
  @Module({ imports: [PublicApiModule, OperationsModule.register(config), ...extraModules] })
  class AppModule {}

  const app = await NestFactory.create(AppModule, {
    bodyParser: false,
    logger: false,
    abortOnError: false,
  })
  app.use(transport(config.origin, log))
  app.useGlobalFilters(new HttpErrors())
  return app
}
