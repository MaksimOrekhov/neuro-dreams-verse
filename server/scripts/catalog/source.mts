import { createHash } from 'node:crypto'
import { checkStorage, FieldError } from './storage.mts'
import {
  createReadStream,
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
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
    fields(
      item,
      'id number title slug description theme publishedAt swatches cover members' +
        (item?.themes === undefined ? '' : ' themes'),
    )
    for (const text of [item.title, item.slug, item.description]) safeText(text)
  }
  for (const w of data.works) {
    fields(
      w,
      'id slug title alt theme tags publishedAt tint portrait landscape palette light ' +
        (w?.content === 'scenery' ? 'content' : 'hair') +
        ' variants' +
        (Object.hasOwn(w, 'characterId') ? ' characterId' : ''),
    )
    for (const text of [w.title, w.slug, w.alt, ...w.tags]) safeText(text)
    fields(w.variants, roles.join(' '))
    for (const v of Object.values(w.variants)) fields(v, 'url version format width height bytes')
  }
}

export function prepare(input: Manifest): Manifest {
  try {
    const data = structuredClone(input)
    for (const w of data.works) {
      if (Object.hasOwn(w, 'characterId') && w.characterId === undefined) delete w.characterId
    }
    checkStorage(data)
    validateManifest(data)
    publicFields(data)
    return data
  } catch (e) {
    if (e instanceof FieldError) throw e
    // Map shared validation failures to safe field paths without echoing input.
    if (e instanceof Error && e.message.startsWith('Invalid catalog: ')) {
      for (const kind of ['works', 'releases'] as const) {
        if (!Array.isArray(input?.[kind])) continue
        const i = input[kind].findIndex(
          (item) =>
            e.message === 'Invalid catalog: ' + kind.slice(0, -1) + ' ' + item?.id + ' date',
        )
        if (i !== -1)
          throw new FieldError(
            kind + '[' + i + '].publishedAt',
            'INVALID_DATE',
            'Expected an existing ISO calendar date.',
          )
      }
      const i = input.works?.findIndex(
        (w) => e.message === 'Invalid catalog: work ' + w?.id + ' character',
      )
      if (i >= 0)
        throw new FieldError(
          'works[' + i + '].characterId',
          'INVALID_CHARACTER',
          'Expected a public identifier or an absent field.',
        )
    }
    throw new FieldError(
      'manifest',
      'INVALID_MANIFEST',
      'Check identities, fields, themes, cover, limits and placements.',
    )
  }
}

function checkedPath(root: string, file: Variant) {
  let path = resolve(root)
  let stat = lstatSync(path)
  if (stat.isSymbolicLink()) throw Error()
  for (const part of file.url.slice(2).split('/')) {
    path = join(path, part)
    stat = lstatSync(path)
    if (stat.isSymbolicLink()) throw Error()
  }
  if (!stat.isFile() || stat.size !== file.bytes) throw Error()
  return { path, stat }
}

function openSource(root: string, file: Variant) {
  const { path, stat } = checkedPath(root, file)
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const actual = fstatSync(fd)
    if (
      actual.dev !== stat.dev ||
      actual.ino !== stat.ino ||
      !actual.isFile() ||
      actual.size !== file.bytes
    )
      throw Error()
    return { path, fd }
  } catch (error) {
    closeSync(fd)
    throw error
  }
}

export function streamSource(root: string, file: Variant) {
  const { path, fd } = openSource(root, file)
  return createReadStream(path, { fd })
}

function checksum(root: string, file: Variant) {
  const { fd } = openSource(root, file)
  try {
    return createHash('sha256').update(readFileSync(fd)).digest('hex')
  } finally {
    closeSync(fd)
  }
}

export function recheckMedia(media: Media, root: string) {
  try {
    for (const file of media.values()) if (checksum(root, file) !== file.sha256) throw Error()
  } catch {
    throw new ImportError(
      'Media changed during import. Restore the verified public files and retry.',
    )
  }
}

export async function inspect(input: Manifest, root = publicRoot) {
  return inspectMedia(prepare(input), root)
}

export async function inspectMedia(data: Manifest, root: string) {
  const media: Media = new Map()
  try {
    // validateManifest restricts URLs to relative WebP keys. Reject symlinked ancestors too.
    const files = new Map(
      data.works.flatMap((w) =>
        roles.map((role) => [w.variants[role].url, w.variants[role]] as const),
      ),
    )
    for (const file of files.values()) checkedPath(root, file)
    validateAssets(data, root)
    // Identical aliases need a byte check per URL but only one full decode.
    const decoded = new Set<string>()
    const sizes = new Set<number>()
    // Reuse Studio's complete decode and hash of the same bytes, once per public key.
    for (const [url, file] of files) {
      let sha256 = sizes.has(file.bytes) ? checksum(root, file) : ''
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
