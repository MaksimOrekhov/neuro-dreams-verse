// Public Studio transfer profile. Local Desktop Edition v1 remains more permissive.
import { takeEvidence } from './premium-qhd.mjs'
import sharp from 'sharp'
import { createHash } from 'node:crypto'
import { crc32, inflateSync } from 'node:zlib'
import { lstat, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual as same } from 'node:util'
import { parseDesktop } from '../src/desktopCatalog.ts'
import { assertDesktopEdition } from '../src/desktopContract.ts'
import { safeText } from '../src/content/editorial.ts'
import { checkFile } from './desktop-check.mjs'
import { validatePublicDesktop } from './desktop-import.mjs'
import { reject } from './identity.mjs'

export const sizes = { thumb: 480, preview: 1280, fullHd: 1920, qhd: 2560, uhd: 3840 }
export const digest = (data) => createHash('sha256').update(data).digest('hex')
export const assets = (w) => ({ thumb: w.thumb, preview: w.preview, ...w.downloads })
export const files = (edition) => edition.works.flatMap((w) => Object.values(assets(w)))
export const serialize = (snapshot) => JSON.stringify(snapshot, null, 2) + '\n'

export function cleanPng(data, file) {
  function check(ok) {
    if (!ok)
      reject(
        'UNSAFE_PNG',
        'media',
        null,
        false,
        'Export a complete RGB8 or RGBA8 PNG with only IHDR, IDAT and IEND.',
      )
  }
  check(data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')))
  const parts = []
  for (let i = 8; i + 12 <= data.length;) {
    const n = data.readUInt32BE(i),
      end = i + 8 + n
    check(end + 4 <= data.length && crc32(data.subarray(i + 4, end)) === data.readUInt32BE(end))
    const type = data.toString('latin1', i + 4, i + 8)
    if (i === 8) {
      check(
        type === 'IHDR' &&
          n === 13 &&
          data.readUInt32BE(16) === file.width &&
          data.readUInt32BE(20) === file.height &&
          data[24] === 8 &&
          [2, 6].includes(data[25]) &&
          data.readUIntBE(26, 3) === 0,
      )
    } else if (type === 'IDAT') parts.push(data.subarray(i + 8, end))
    else {
      check(type === 'IEND' && n === 0 && end + 4 === data.length && parts.length)
      const compressed = Buffer.concat(parts)
      const length = (1 + file.width * (data[25] === 2 ? 3 : 4)) * file.height
      const { buffer, engine } = inflateSync(compressed, { info: true, maxOutputLength: length })
      check(engine.bytesWritten === compressed.length && buffer.length === length)
      return
    }
    i = end + 4
  }
  check(false)
}

export async function publicFile(root, file) {
  try {
    return await checkFile(root, file, cleanPng)
  } catch (e) {
    if (e.detail) throw e
    reject(
      e.code === 'ENOENT'
        ? 'MISSING_FILE'
        : e.message.includes('SHA-256')
          ? 'HASH_MISMATCH'
          : 'INVALID_MEDIA',
      'media',
      null,
      false,
      'Check path, byte count, SHA-256, PNG decoding and dimensions.',
    )
  }
}

function editorial(value) {
  try {
    safeText(value)
    if (
      /\b(?:exif|xmp|sampler|scheduler|cfg|steps|checkpoint|lora|metadata|parameters|comment|denoise|model hash|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\b/i.test(
        value,
      )
    )
      throw Error()
  } catch {
    reject(
      'UNSAFE_METADATA',
      'editorial',
      null,
      false,
      'Use only public English titles and descriptions.',
    )
  }
}

// Reserve by public content, never by a Studio UUID, local path or generation ID.
export function project(input) {
  const entry = structuredClone(input)
  const { works, release } = entry
  editorial(release.title)
  if (release.description !== undefined) editorial(release.description)
  const cover = release.members.indexOf(release.cover)
  const keys = works.map((w) => w.downloads.qhd.sha256)
  release.id = release.slug = 'desktop-' + digest(JSON.stringify([...keys].sort())).slice(0, 20)
  for (const [i, w] of works.entries()) {
    editorial(w.title)
    editorial(w.alt)
    w.id = Number.parseInt(keys[i].slice(0, 12), 16)
    w.slug = 'desktop-' + keys[i].slice(0, 20)
    for (const [role, file] of Object.entries(assets(w))) {
      if (file.width !== sizes[role] || file.format !== 'png' || file.bytes > 64 * 1024 ** 2)
        reject('INVALID_MEDIA', role, i + 1, false, 'Check Desktop Studio PNG profile.')
      file.path = 'media/' + file.sha256 + '.png'
    }
  }
  release.members = works.map((w) => w.id)
  release.cover = release.members[cover]
  return entry
}

export function checkEntries(editions, { dryRun = false } = {}) {
  try {
    validatePublicDesktop(editions, { dryRun })
  } catch {
    reject(
      'IDENTITY_CONFLICT',
      'catalog',
      null,
      false,
      'Check public identities, orientation and source hashes.',
    )
  }
  for (const entry of editions)
    if (!same(project(entry), entry)) reject('IDENTITY_CONFLICT', 'assignment')
}

export async function jsonFile(root, name) {
  const path = join(root, name)
  if (!(await lstat(root)).isDirectory() || !(await lstat(path)).isFile())
    reject('INVALID_INPUT', 'path')
  return readFile(path, 'utf8')
}

// Catch a swapped derivative even if its manifest digest was updated. This
// is a coarse consistency check, not proof of a private image or AI model.
async function verifyWorks(root, edition, pixels = new Map()) {
  const sample = async (file, expected, premium = false) => {
    const bytes = await publicFile(root, file)
    if (
      (premium && bytes[25] !== 2) ||
      (expected && digest(await sharp(bytes).raw().toBuffer()) !== expected)
    )
      reject('PREMIUM_PIXEL_MISMATCH', 'qhd')
    return sharp(bytes).removeAlpha().resize(32, 18).raw().toBuffer()
  }
  for (const [i, w] of edition.works.entries()) {
    const { qhd, ...derived } = assets(w)
    const reference = await sample(qhd, pixels.get(i), qhd.method === 'diffusion-premium')
    for (const [role, file] of Object.entries(derived)) {
      const pixels = await sample(file)
      const error = pixels.reduce((sum, p, i) => sum + Math.abs(p - reference[i]), 0)
      if (error > 8 * pixels.length)
        reject(
          'UNRELATED_DERIVATIVE',
          role,
          null,
          false,
          'Prepare this derivative from the selected QHD.',
        )
    }
  }
}

// The publishing workspace contains only the approved transfer. Walk one
// level at a time so even unlisted links and directories cannot be followed.
async function checkPackage(folder, edition) {
  const allowed = new Set(['edition.json', ...files(edition).map((f) => f.path)])
  const dirs = new Set()
  for (const path of allowed) {
    for (let i = path.indexOf('/'); i >= 0; i = path.indexOf('/', i + 1)) dirs.add(path.slice(0, i))
  }
  async function visit(prefix) {
    for (const item of await readdir(join(folder, prefix), { withFileTypes: true })) {
      const path = prefix + item.name
      if (item.isDirectory() && dirs.has(path)) await visit(path + '/')
      else if (!item.isFile() || !allowed.delete(path)) reject('UNEXPECTED_FILE', 'workspace')
    }
  }
  await visit('')
  if (allowed.size) reject('MISSING_FILE', 'workspace')
}

export async function candidate(folder, version = 1, publish = false) {
  const body = await jsonFile(folder, 'edition.json')
  const input = JSON.parse(body)
  if (input?.version !== version) reject('UNSUPPORTED_VERSION', 'edition.version')
  const pixels = version === 2 ? takeEvidence(input) : undefined
  try {
    assertDesktopEdition(input, version)
  } catch {
    reject(
      'INVALID_EDITION',
      'edition',
      null,
      false,
      'Check Desktop fields, members, orientation, roles and cleaned QHD references.',
    )
  }
  if (publish) await checkPackage(folder, input)
  const entry = project(input)
  checkEntries([entry], { dryRun: version === 2 })
  const originals = new Map(files(input).map((f) => [f.sha256, f]))
  await verifyWorks(folder, input, pixels)
  return {
    entry,
    fingerprint: digest(body),
    readFile: (f) => publicFile(folder, originals.get(f.sha256)),
  }
}

export async function repository(root) {
  const body = await jsonFile(root, 'catalog.json')
  const snapshot = parseDesktop(body)
  if (serialize(snapshot) !== body) reject('INVALID_CATALOG', 'catalog.json')
  if (snapshot.editions.some((e) => e.version === 2 && !e.publication))
    reject('DRY_RUN_ONLY', 'desktopVersion')
  checkEntries(snapshot.editions)
  for (const edition of snapshot.editions) await verifyWorks(root, edition)
  return { snapshot, readFile: (file) => publicFile(root, file) }
}
