import { z } from 'zod'
import { BadRequestException, ConflictException } from '@nestjs/common'
import { roles } from '../../../app/src/content/schema.ts'
import { validateEditorial } from '../../../app/src/content/editorial.ts'
import { describe } from '../../../app/scripts/studio.mjs'
import { release } from '../../src/catalog/contract.ts'
import { hash, prepare } from '../catalog/source.mts'
export const checksum = z.string().regex(/^[0-9a-f]{64}$/)
const schema = z.strictObject({
  version: z.literal(1),
  operationId: z.string().uuid().lowercase(),
  base: z
    .string()
    .regex(/^[1-9][0-9]{0,18}$/)
    .refine((v) => BigInt(v) <= 9223372036854775807n),
  sourceDigest: checksum,
  entry: z.strictObject({ release, works: z.array(z.unknown()).min(1).max(32) }),
  assets: z.array(
    z.strictObject({
      url: z.string(),
      bytes: z
        .number()
        .int()
        .positive()
        .max(8 * 1024 ** 2),
      sha256: checksum,
    }),
  ),
})
export function valid(condition) {
  if (!condition) throw new BadRequestException()
}
export function requireState(condition, reason = 'STALE_REVIEW') {
  if (!condition) throw new ConflictException(reason)
}
export const reviewId = (c) => hash(['sandbox-v1', c])
export function files({ entry, assets }) {
  let index = 0
  return entry.works.flatMap((w) =>
    roles.map((role) => {
      const variant = w.variants[role]
      const item = assets[index++]
      valid(item?.url === variant.url && item.bytes === variant.bytes && variant.version === 1)
      return { ...variant, role, sha256: item.sha256 }
    }),
  )
}
export function candidate(input) {
  try {
    const c = schema.parse(input)
    const { release: r, works } = c.entry
    // Studio v1 derives id from slug. The catalog also supports opaque case-sensitive IDs.
    validateEditorial([{ release: { ...r, id: r.slug }, works }])
    valid(!/\b(lora|model|sampler|checkpoint|comfy|negative)\b/i.test(JSON.stringify(c.entry)))
    valid(works.every((w) => Array.isArray(w.tags) && w.tags.length === new Set(w.tags).size))
    valid(c.assets.length === works.length * 3)
    const shapes = new Map()
    for (const file of files(c)) {
      const limit = { thumb: 384, preview: 1600, download: 8192 }[file.role]
      valid(
        Number.isSafeInteger(file.width) &&
          Number.isSafeInteger(file.height) &&
          Math.max(file.width, file.height) <= limit,
      )
      const shape = [file.width, file.height, file.bytes].join('/')
      valid(!shapes.has(file.sha256) || shapes.get(file.sha256) === shape)
      shapes.set(file.sha256, shape)
    }
    prepare({
      version: 1,
      works,
      releases: [r],
      home: { featured: [{ release: r.id, work: r.cover }], collections: [r.id], latestCount: 1 },
    })
    return c
  } catch {
    throw new BadRequestException()
  }
}
export function summary(c, known) {
  const list = files(c),
    distinct = new Map(list.map((f) => [f.sha256, f]))
  const fresh = [...distinct.values()].filter((f) => !known.has(f.sha256))
  const frames = c.entry.works.map(describe)
  return {
    base: c.base,
    works: frames.length,
    ids: c.entry.release.members,
    release: c.entry.release.id,
    number: c.entry.release.number,
    files: list.length,
    newObjects: fresh.length,
    newBytes: fresh.reduce((n, f) => n + f.bytes, 0),
    reused: list.length - fresh.length,
    conflicts: [],
    warnings: frames.flatMap(({ id, crops }) =>
      crops
        .filter((f) => f.undersized || f.clockRisk)
        .map(({ ratio, undersized, clockRisk }) => ({ id, ratio, undersized, clockRisk })),
    ),
  }
}
