import 'reflect-metadata'
import { Controller, Get, Module, ServiceUnavailableException } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { assertReady, database, settings } from './bootstrap'

@Controller('health')
class HealthController {
  private readonly pool = database()

  @Get('live')
  live() {
    return { status: 'alive' }
  }

  @Get('ready')
  async ready() {
    try {
      await assertReady(this.pool, settings().media)
      return { status: 'ready' }
    } catch {
      throw new ServiceUnavailableException('Local storage unavailable')
    }
  }

  async onApplicationShutdown() {
    await this.pool.end()
  }
}

@Module({ controllers: [HealthController] })
class AppModule {}

async function start() {
  settings()
  const app = await NestFactory.create(AppModule)
  app.enableShutdownHooks()
  await app.listen(3000, process.env.NDV_BIND || '127.0.0.1')
}

void start()
