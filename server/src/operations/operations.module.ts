import {
  Controller,
  Get,
  Inject,
  Module,
  ServiceUnavailableException,
  type DynamicModule,
} from '@nestjs/common'
import { assertReady, database, type Config } from '../bootstrap'
import { LocalStorage } from '../media/local'
import { assertIdentity } from '../media/storage'

export class Storage {
  readonly pool
  constructor(readonly config: Config) {
    this.pool = database(config)
  }

  // Nest closes the HTTP listener and waits for active responses before this hook.
  async onApplicationShutdown() {
    await this.pool.end()
  }
}

@Controller('health')
class HealthController {
  constructor(@Inject(Storage) private readonly storage: Storage) {}

  @Get('live')
  live() {
    return { status: 'alive' }
  }

  @Get('ready')
  async ready() {
    try {
      const { pool, config } = this.storage
      await assertReady(pool, config.media)
      if (config.production) {
        const { rows } = await pool.query('SELECT storage_id FROM public.media_binding')
        if (rows.length) await assertIdentity(new LocalStorage(config.media), rows[0].storage_id)
      }
      return { status: 'ready' }
    } catch {
      throw new ServiceUnavailableException()
    }
  }
}

@Module({})
export class OperationsModule {
  static register(config: Config): DynamicModule {
    return {
      module: OperationsModule,
      exports: [Storage],
      controllers: [HealthController],
      providers: [{ provide: Storage, useFactory: () => new Storage(config) }],
    }
  }
}
