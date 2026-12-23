import { checkDownload, downloadSize, limits } from '../src/mediaLimits.ts'
import sharp from 'sharp'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { format, resolveConfig } from 'prettier'
import { pathToFileURL } from 'node:url'

export async function prepare(input, slug, version, legacy = false) {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || !Number.isSafeInteger(version) || version < 1)
    throw Error('Use a lowercase slug and positive version')
  const master = sharp(input, { failOn: 'warning', limitInputPixels: limits.master })
  const meta = await master.metadata().catch((cause) => {
    throw Error(
      slug +
        ' — check file integrity and limit of ' +
        limits.master +
        ' master pixels. Reduce oversized inputs before preparing.',
      { cause },
    )
  })
  const size = downloadSize(meta.autoOrient)
  if (!['png', 'jpeg', 'webp'].includes(meta.format) || meta.pages > 1)
    throw Error('Use a still PNG, JPEG or WebP')
  const base = master.autoOrient().flatten({ background: '#100e18' }).toColourspace('srgb')
  const result = {}
  for (const [role, edge, quality] of [
    ['thumb', 384, 88],
    ['preview', legacy ? 560 : 1600, 91],
    ['download', Math.max(size.width, size.height), 96],
  ]) {
    const image = base.clone()
    image.resize(edge, edge, { fit: 'inside', withoutEnlargement: true })
    const original = legacy && role === 'download'
    const bytes = original
      ? await readFile(input)
      : await image.webp({ quality, effort: 5, smartSubsample: true }).toBuffer()
    const decoded = sharp(bytes, { failOn: 'warning' })
    const info = await decoded.metadata()
    if (role === 'download') checkDownload(info, slug)
    if (
      info.format !== 'webp' ||
      info.space !== 'srgb' ||
      info.exif ||
      info.xmp ||
      info.iptc ||
      info.icc ||
      info.hasAlpha
    )
      throw Error('Unexpected image metadata')
    await decoded.raw().toBuffer()
    const url = original
      ? './' + slug + '.webp'
      : './media/' + slug + '-v' + version + '-' + role + '.webp'
    result[role] = {
      bytes,
      variant: {
        url,
        version,
        format: 'webp',
        width: info.width,
        height: info.height,
        bytes: bytes.length,
      },
    }
  }
  return result
}

async function generate(input, slug, version, legacy) {
  const result = await prepare(input, slug, version, legacy)
  await mkdir('public/media', { recursive: true })
  const variants = {}
  for (const [role, { bytes, variant }] of Object.entries(result)) {
    variants[role] = variant
    const file = 'public/' + variant.url
    try {
      await writeFile(file, bytes, { flag: 'wx' })
    } catch (error) {
      if (error.code !== 'EEXIST' || !(await readFile(file)).equals(bytes))
        throw Error('Cannot replace ' + file + ' — increment version', { cause: error })
    }
  }
  return variants
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , input, slug, version] = process.argv
  const records = {}
  if (input === '--demo') {
    for (let i = 0; i < 8; i++) {
      const id = 'art' + i
      records[id] = await generate('public/' + id + '.webp', id, 1, true)
    }
  } else {
    if (!input || !slug || !version) throw Error('Expected source path, slug and version')
    records[slug] = await generate(input, slug, Number(version), false)
  }
  const file =
    'src/content/' + (input === '--demo' ? 'demos' : slug + '-v' + version) + '.assets.ts'
  const code = 'export default ' + JSON.stringify(records) + ' as const'
  await writeFile(
    file,
    await format(code, { ...(await resolveConfig(file)), parser: 'typescript' }),
  )
  console.log(file, JSON.stringify(records))
}
