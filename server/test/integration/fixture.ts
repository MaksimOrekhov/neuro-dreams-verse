import { Body, Controller, Get, Module, Post } from '@nestjs/common'
import { z } from 'zod'
import { StrictInput } from '../../src/http/errors'

const command = z.strictObject({ count: z.number().int().positive() })

export function probes(entered: () => void, release: Promise<void>) {
  @Controller('test')
  class TestController {
    @Post()
    submit(@Body(new StrictInput(command)) value: z.infer<typeof command>) {
      return value
    }

    @Get('pending')
    async pending() {
      entered()
      await release
      return { done: true }
    }

    @Get('broken')
    broken() {
      throw Error('private probe detail')
    }
  }

  @Module({ controllers: [TestController] })
  class ProbeModule {}
  return ProbeModule
}
