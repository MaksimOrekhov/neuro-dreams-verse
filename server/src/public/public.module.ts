import { Controller, Get, Module, Query } from '@nestjs/common'
import { StrictInput } from '../http/errors'
import { maxJsonBytes } from '../http/transport'
import { capabilities } from './contract'

@Controller()
class PublicController {
  @Get(capabilities.path)
  describe(@Query(new StrictInput(capabilities.query)) _query: Record<string, never>) {
    return capabilities.response.parse({ version: 'v1', maxJsonBytes })
  }
}

@Module({ controllers: [PublicController] })
export class PublicApiModule {}
