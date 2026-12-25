import { z } from 'zod'
import { releaseId, workId as work } from '../catalog/identifiers'
import { errorSchema } from '../http/errors'
export const libraryPath = '/api/v1/me/library'
export const operationsPath = libraryPath + '/operations'
const uuid = z
  .string()
  .uuid()
  .regex(/^[0-9a-f-]+$/)
const revision = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,18})$/)
  .refine((v) => v.length < 19 || v <= '9223372036854775807')
export const validName = (value: string) => {
  const trimmed = value.trim()
  return (
    trimmed.length > 0 &&
    trimmed.length <= 32 &&
    !value.includes('\0') &&
    Buffer.from(value).toString() === value &&
    !['saved', 'all saved', 'recent', 'downloads'].includes(trimmed.toLowerCase())
  )
}
const name = z.string().max(32).refine(validName)
const items = z
  .array(work)
  .max(1000)
  .refine((v) => new Set(v).size === v.length)
const ids = items.min(1)
const folderId = uuid
const command = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('save'), ids }),
  z.strictObject({ type: z.literal('unsave'), ids }),
  z.strictObject({ type: z.literal('bookmark'), releaseId }),
  z.strictObject({ type: z.literal('unbookmark'), releaseId }),
  z.strictObject({
    type: z.literal('createFolder'),
    folderId: uuid.optional(),
    name,
    ids: items.optional(),
  }),
  z.strictObject({ type: z.literal('renameFolder'), folderId, name }),
  z.strictObject({ type: z.literal('deleteFolder'), folderId }),
  z.strictObject({ type: z.literal('add'), folderId, ids }),
  z.strictObject({ type: z.literal('remove'), folderId, ids }),
  z.strictObject({ type: z.literal('move'), from: uuid, to: uuid, ids }),
  z.strictObject({ type: z.literal('undo'), target: uuid }),
])
export const operation = z.strictObject({ operationId: uuid, expectedRevision: revision, command })
export type Operation = z.infer<typeof operation>
export type Command = Operation['command']
export const library = z.strictObject({
  revision,
  saved: z.array(work),
  bookmarks: z.array(releaseId),
  folders: z.array(z.strictObject({ id: uuid, name, ids: z.array(work) })),
})
const reference = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('saved'), workId: work }),
  z.strictObject({ kind: z.literal('bookmark'), releaseId }),
  z.strictObject({ kind: z.literal('folder'), folderId }),
  z.strictObject({ kind: z.literal('member'), folderId, workId: work }),
])
export type Ref = z.infer<typeof reference>
export const result = z.strictObject({
  operationId: uuid,
  revision,
  changed: z.boolean(),
  folderId: uuid.optional(),
  undo: z
    .strictObject({
      restored: z.array(reference),
      skipped: z.array(
        z.strictObject({
          item: reference,
          reason: z.enum(['MODIFIED', 'DEPENDENCY', 'NAME_TAKEN']),
        }),
      ),
    })
    .optional(),
})
export type Result = z.infer<typeof result>
export const conflict = errorSchema.extend({
  currentRevision: revision,
  independent: z.boolean().optional(),
  reason: z.enum([
    'STALE_REVISION',
    'OPERATION_REUSED',
    'UNKNOWN_WORK',
    'UNKNOWN_RELEASE',
    'NOT_SAVED',
    'NOT_MEMBER',
    'FOLDER_NOT_FOUND',
    'NAME_TAKEN',
    'INVALID_MOVE',
    'NOT_UNDOABLE',
    'ALREADY_UNDONE',
    'REVISION_LIMIT',
  ]),
})
export type Reason = z.infer<typeof conflict>['reason']
