import {
  BadRequestException,
  Catch,
  HttpException,
  type ArgumentsHost,
  type ExceptionFilter,
  type PipeTransform,
} from '@nestjs/common'
import type { Response } from 'express'
import { z } from 'zod'

export const failures = {
  400: 'INVALID_REQUEST',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  429: 'RATE_LIMITED',
  500: 'INTERNAL_ERROR',
  503: 'UNAVAILABLE',
} as const

export const errorSchema = z.strictObject({
  code: z.enum(Object.values(failures)),
  requestId: z.string().uuid(),
  fields: z.array(z.strictObject({ field: z.string(), code: z.string() })),
  retryable: z.boolean(),
})

type Field = z.infer<typeof errorSchema>['fields'][number]

class InvalidInput extends BadRequestException {
  constructor(readonly fields: Field[]) {
    super()
  }
}

export class StrictInput<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: z.ZodType<T>) {}
  transform(value: unknown): T {
    const result = this.schema.safeParse(value)
    if (!result.success) {
      throw new InvalidInput(
        result.error.issues.slice(0, 20).map((issue) => ({
          field: issue.path.join('.') || '$',
          code: issue.code,
        })),
      )
    }
    return result.data
  }
}

// Never serialize third-party exceptions, submitted values or raw parser messages.
export function fail(response: Response, status: number, fields: Field[] = []) {
  if (response.headersSent) return response.end()
  response.setHeader('Cache-Control', 'no-store')
  const known = Object.hasOwn(failures, status) ? (status as keyof typeof failures) : 500
  return response.status(known).json({
    code: failures[known],
    requestId: response.getHeader('X-Request-Id'),
    fields,
    retryable: known === 429 || known === 503,
  })
}

@Catch()
export class HttpErrors implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    fail(
      host.switchToHttp().getResponse<Response>(),
      error instanceof HttpException ? error.getStatus() : 500,
      error instanceof InvalidInput ? error.fields : [],
    )
  }
}
