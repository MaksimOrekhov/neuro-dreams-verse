import { z } from 'zod'

export const workId = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)

// Match the importer's indexed byte budget. ASCII makes one code unit one byte.
// Only the exact spelling "All" is reserved by the catalog filter.
export const releaseId = z
  .string()
  .min(1)
  .max(2600)
  .regex(/^(?!All$)[A-Za-z0-9][A-Za-z0-9_-]*$/)
