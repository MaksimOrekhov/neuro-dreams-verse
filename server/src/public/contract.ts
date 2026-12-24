import { z } from 'zod'

// Only public operations belong here. Nest handlers and offline generation use
// the same paths and strict schemas. The first endpoint has no query fields.
export const capabilities = {
  path: '/api/v1/capabilities',
  method: 'get',
  operationId: 'getCapabilities',
  description: 'Public API version and maximum JSON request size in bytes',
  query: z.strictObject({}),
  response: z.strictObject({
    version: z.literal('v1'),
    maxJsonBytes: z.number().int().positive(),
  }),
} as const

export const publicOperations = [capabilities] as const
