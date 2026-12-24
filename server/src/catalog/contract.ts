import { z } from 'zod'
import { mediaPath, pattern, parseName } from '../media/url'
import { maxBytes } from '../media/storage'

export const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
const identifier = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/)
const text = z.string().regex(/\S/)
const id = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const positive = z.number().int().positive().max(2147483647)
const color = z.string().regex(/^#[a-fA-F0-9]{6}$/)
const point = z.string().regex(/^(100|[1-9]?\d)% (100|[1-9]?\d)%$/)
const entry = {
  slug,
  title: text,
  theme: z.enum(['Celestial', 'Gothic', 'Nature', 'Myth']),
  publishedAt: z.iso.date().refine((date) => !date.startsWith('0000-')),
}
const variant = z.strictObject({
  url: z.string().regex(new RegExp('^' + mediaPath + pattern.slice(1))),
  version: positive,
  format: z.literal('webp'),
  width: positive,
  height: positive,
  bytes: z.number().int().positive().max(maxBytes),
})
export const work = z.strictObject({
  ...entry,
  id,
  alt: text,
  tags: z.array(text).min(1),
  characterId: identifier.optional(),
  tint: color,
  portrait: point,
  landscape: point,
  palette: z.array(z.enum(['Violet', 'Blue', 'Green', 'Gold', 'Rose', 'Red', 'Silver'])).min(1),
  light: z.enum(['Bright', 'Soft', 'Dark']),
  hair: z.enum(['Silver', 'Black', 'Blonde', 'Auburn', 'Violet']),
  variants: z.strictObject({ thumb: variant, preview: variant, download: variant }),
})
export const release = z.strictObject({
  ...entry,
  id: identifier,
  number: positive,
  description: text,
  swatches: z.array(color).min(1),
  cover: id,
  members: z.array(id).min(1),
})
export const manifest = z.strictObject({
  version: z.literal(1),
  works: z.array(work).min(1),
  releases: z.array(release).min(1),
  home: z.strictObject({
    latestCount: positive,
    collections: z.array(identifier).min(1),
    featured: z.array(z.strictObject({ work: id, release: identifier })).min(1),
  }),
})
const envelope = {
  schemaVersion: z.literal(1),
  revision: z
    .string()
    .regex(/^[1-9]\d{0,18}$/)
    .refine((v) => v.length < 19 || v <= '9223372036854775807'),
}
export const responses = {
  catalog: z.strictObject({ ...envelope, catalog: manifest }),
  work: z.strictObject({ ...envelope, work }),
  release: z.strictObject({ ...envelope, release }),
}
export type Resource = keyof typeof responses
export const paths = {
  catalog: '/api/v1/catalog',
  work: '/api/v1/works/:slug',
  release: '/api/v1/releases/:slug',
} as const

// Every role is tied to its owner and version. Deduplicate only identical objects.
export function references(data: z.infer<typeof manifest>) {
  const files = new Map<string, { sha256: string; bytes: number }>()
  for (const item of data.works) {
    for (const [role, file] of Object.entries(item.variants)) {
      const ref = parseName(file.url.slice(mediaPath.length))
      if (
        !ref ||
        ref.work !== String(item.id) ||
        ref.role !== role ||
        ref.version !== String(file.version) ||
        (files.has(ref.sha256) && files.get(ref.sha256)?.bytes !== file.bytes)
      )
        throw Error('Invalid published variant')
      files.set(ref.sha256, { sha256: ref.sha256, bytes: file.bytes })
    }
  }
  return [...files.values()]
}
