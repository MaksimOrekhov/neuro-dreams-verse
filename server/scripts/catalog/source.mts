import { createHash } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateAssets } from '../../../app/scripts/validateAssets.ts'
import { validateFiles } from '../../../app/scripts/release.mjs'
import { fields, safeText } from '../../../app/src/content/editorial.ts'
import {
  roles,
  validateManifest,
  type Manifest,
  type Variant,
} from '../../../app/src/content/schema.ts'
import { buildCatalog } from '../../../app/src/catalog.ts'
import { buildVolumes } from '../../../app/src/collections.ts'
import { isDeepStrictEqual } from 'node:util'

export const publicRoot = fileURLToPath(new URL('../../../app/public/', import.meta.url))
export class ImportError extends Error {}
export function hash(value: unknown) {
  return createHash('sha256')
    .update(
      JSON.stringify(value, (_, v) =>
        v && typeof v === 'object' && !Array.isArray(v)
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, v[k]]),
            )
          : v,
      ),
    )
    .digest('hex')
}
export type Media = Map<string, Variant & { sha256: string }>
export function digest(data: Manifest, media: Media) {
  return hash([data, data.works.map((w) => roles.map((r) => media.get(w.variants[r].url)?.sha256))])
}

function publicFields(data: Manifest) {
  fields(data, 'version home works releases')
  fields(data.home, 'collections featured latestCount')
  for (const slot of data.home.featured) fields(slot, 'work release')
  for (const item of data.releases) {
    fields(item, 'id number title slug description theme publishedAt swatches cover members')
    for (const text of [item.title, item.slug, item.description]) safeText(text)
  }
  for (const w of data.works) {
    fields(
      w,
      'id slug title alt theme tags publishedAt tint portrait landscape palette light hair variants' +
        (Object.hasOwn(w, 'characterId') ? ' characterId' : ''),
    )
    for (const text of [w.title, w.slug, w.alt, ...w.tags]) safeText(text)
    fields(w.variants, roles.join(' '))
    for (const v of Object.values(w.variants)) fields(v, 'url version format width height bytes')
  }
}

export async function inspect(data: Manifest, root = publicRoot) {
  try {
    validateManifest(data)
    publicFields(data)
  } catch {
    throw new ImportError(
      'Invalid public manifest. Check identities, fields, themes, cover, limits and placements.',
    )
  }
  const media: Media = new Map()
  try {
    // validateManifest restricts URLs to relative WebP keys. Reject symlinked ancestors too.
    const files = new Map(
      data.works.flatMap((w) =>
        roles.map((role) => [w.variants[role].url, w.variants[role]] as const),
      ),
    )
    for (const [url, file] of files) {
      let path = root
      for (const part of url.slice(2).split('/')) {
        path = join(path, part)
        if (lstatSync(path).isSymbolicLink()) throw Error()
      }
      const stat = lstatSync(path)
      if (!stat.isFile() || stat.size !== file.bytes) throw Error()
    }
    validateAssets(data, root)
    // Identical aliases need a byte check per URL but only one full decode.
    const decoded = new Set<string>()
    const sizes = new Set<number>()
    // Reuse Studio's complete decode and hash of the same bytes, once per public key.
    for (const [url, file] of files) {
      let sha256 = sizes.has(file.bytes)
        ? createHash('sha256')
            .update(readFileSync(join(root, url)))
            .digest('hex')
        : ''
      if (!decoded.has(sha256)) {
        const [verified] = await validateFiles({ works: [{ variants: { file } }] }, root)
        sha256 = verified
        decoded.add(sha256)
        sizes.add(file.bytes)
      }
      media.set(url, { ...file, sha256 })
    }
  } catch {
    throw new ImportError(
      'Media verification failed. Check public WebP availability, bytes, dimensions and decoding.',
    )
  }
  return { data, media, digest: digest(data, media) }
}
export type Source = Awaited<ReturnType<typeof inspect>>

export function verify(expected: Manifest, actual: Manifest) {
  if (!isDeepStrictEqual(actual, expected)) throw new ImportError('Manifest round-trip mismatch')
  const before = buildCatalog(expected)
  const after = buildCatalog(actual)
  if (
    !isDeepStrictEqual(before, after) ||
    !isDeepStrictEqual(buildVolumes(before), buildVolumes(after))
  )
    throw new ImportError('Gallery projection mismatch')
}
