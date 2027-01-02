import { z } from 'zod'
import { slug, topics } from './contract'

export const desktopPath = '/api/v1/desktop/'
export const desktopName = /^([a-f0-9]{64})\.(png|webp)$/
const positive = z.number().int().positive()
const unit = z.number().min(0).max(1)
const text = z.string().regex(/\S/)
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const orientation = z.literal('desktop')
const point = z.strictObject({ x: unit, y: unit })
const box = point
  .extend({ width: unit.positive(), height: unit.positive() })
  .refine((b) => b.x + b.width <= 1 && b.y + b.height <= 1)
const ai = 'RealESRGAN_x4plus_anime_6B-x4-lanczos3'
// Keep a closed public allowlist. Only content-addressed paths cross the API,
// never the private import directory or staging metadata.
const file = z
  .strictObject({
    path: z.string().regex(/^media\/[a-f0-9]{64}\.(png|webp)$/),
    width: positive,
    height: positive,
    bytes: positive,
    sha256: digest,
    format: z.enum(['png', 'webp']),
    method: z.enum(['original', 'diffusion-premium', 'lanczos3', ai]),
    sourceSha256: digest.optional(),
  })
  .refine((f) => f.path === 'media/' + f.sha256 + '.' + f.format && f.width * 9 === f.height * 16)

export const desktopCatalog = z.strictObject({
  schemaVersion: z.literal(1),
  revision: z
    .string()
    .regex(/^[1-9]\d{0,18}$/)
    .refine((s) => BigInt(s) <= 9223372036854775807n),
  editions: z.array(
    z.strictObject({
      version: z.union([z.literal(1), z.literal(2)]),
      publication: z.literal('desktop.premiumQhd.publish.v1').optional(),
      orientation,
      release: z.strictObject({
        id: slug,
        slug,
        title: text,
        description: z
          .string()
          .regex(/^[A-Za-z0-9][A-Za-z0-9 .,!?'-]{0,299}$/)
          .optional(),
        themes: z
          .array(z.enum(topics))
          .min(1)
          .max(topics.length)
          .refine((v) => new Set(v).size === v.length)
          .optional(),
        cover: positive,
        members: z.array(positive).min(1),
      }),
      works: z
        .array(
          z.strictObject({
            orientation,
            id: positive,
            slug,
            title: text,
            alt: text,
            content: z.enum(['character', 'scenery']),
            focus: point.optional(),
            palette: z
              .array(z.string().regex(/^#[a-fA-F0-9]{6}$/))
              .min(1)
              .max(8)
              .optional(),
            protectedAreas: z.array(box).max(64).optional(),
            thumb: file,
            preview: file,
            downloads: z.strictObject({ qhd: file, fullHd: file, uhd: file.optional() }),
          }),
        )
        .min(1),
    }),
  ),
})

export function verifyDesktop(row: {
  revision: string
  snapshot: unknown
  assets: Record<string, number>
}) {
  const snapshot = desktopCatalog.parse(row.snapshot)
  if (row.revision !== snapshot.revision) throw Error('Desktop revision mismatch')
  const ids = new Set<number>(),
    slugs = new Set<string>(),
    releases = new Set<string>(),
    names = new Set<string>()
  const referenced = new Set<string>()
  for (const { version, publication, release, works } of snapshot.editions) {
    if (
      (version === 2) !== Boolean(publication) ||
      (version === 2 && !works.some((w) => w.downloads.qhd.method === 'diffusion-premium')) ||
      releases.has(release.id) ||
      names.has(release.slug) ||
      !release.members.includes(release.cover) ||
      release.members.length !== works.length
    )
      throw Error('Invalid desktop release')
    releases.add(release.id)
    names.add(release.slug)
    for (const [index, w] of works.entries()) {
      if (ids.has(w.id) || slugs.has(w.slug) || w.id !== release.members[index])
        throw Error('Invalid desktop identity')
      ids.add(w.id)
      slugs.add(w.slug)
      const { qhd, fullHd, uhd } = w.downloads
      if (
        qhd.width !== 2560 ||
        qhd.format !== 'png' ||
        (qhd.method !== 'original' && !(version === 2 && qhd.method === 'diffusion-premium')) ||
        qhd.sourceSha256 !== undefined ||
        fullHd.width !== 1920 ||
        (uhd && uhd.width !== 3840) ||
        w.thumb.width >= w.preview.width ||
        w.preview.width >= 1920
      )
        throw Error('Invalid desktop variants')
      for (const f of [w.thumb, w.preview, ...Object.values(w.downloads)]) {
        if (
          f !== qhd &&
          (f.sourceSha256 !== qhd.sha256 ||
            f.sha256 === qhd.sha256 ||
            (f.method !== 'lanczos3' && !(f === uhd && f.method === ai)))
        )
          throw Error('Invalid desktop provenance')
        if (row.assets[f.path] !== f.bytes) throw Error('Desktop media unavailable')
        referenced.add(f.path)
      }
    }
  }
  if (referenced.size !== Object.keys(row.assets).length) throw Error('Unexpected desktop media')
  return snapshot
}
