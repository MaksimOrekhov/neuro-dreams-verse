import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import {
  mkdir,
  readFile,
  writeFile,
  rename,
  rm,
  mkdtemp,
  realpath,
  readdir,
} from 'node:fs/promises'
import { resolve, join, relative, isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'
import { format, resolveConfig } from 'prettier'
import sharp from 'sharp'
import { manifest } from '../src/content/manifest.ts'
import { combine } from '../src/content/live.ts'
import { validateManifest, roles } from '../src/content/schema.ts'
import { ratios } from '../src/mediaLimits.ts'
import { initialFrame } from '../src/fit.ts'
import holly from '../src/content/holly-archer-v1.assets.ts'
import { validateAssets } from './validateAssets.ts'
import { project, readScenes, validateSelection } from './selection.mjs'

const json = async (path) => JSON.parse(await readFile(path, 'utf8'))
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const index = 'src/content/published.json'
const filesOf = (entry) => entry.works.flatMap((w) => Object.values(w.variants))
const escape = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

async function proof(entry, root) {
  const html = [
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Release review</title><style>body{background:#100e18;color:#eee9ff;font:16px system-ui;max-width:980px;margin:auto;padding:20px}h1,h2{font-family:Georgia}figure{display:inline-block;margin:4px}img{border-radius:12px;max-width:100%}pre{white-space:pre-wrap;overflow-wrap:anywhere}figcaption,p{color:#c6b7dd}</style>',
  ]
  const r = entry.release
  html.push(
    '<h1>' +
      r.title +
      '</h1><p>' +
      (r.themes ?? [r.theme]).join(' · ') +
      ' · ' +
      r.publishedAt +
      ' · ' +
      entry.works.length +
      ' selected</p><p>' +
      r.description +
      '</p>',
  )
  const figure = async (image, label, width) => {
    const data = await image.resize({ width, withoutEnlargement: true }).webp().toBuffer()
    html.push(
      '<figure><img width="' +
        width +
        '" alt="" src="data:image/webp;base64,' +
        data.toString('base64') +
        '"><figcaption>' +
        label +
        '</figcaption></figure>',
    )
  }
  const cover = entry.works.find((w) => w.id === r.cover)
  const file = (w) => join(root, w.variants.download.url)
  const size = cover.variants.download
  const [x, y] = cover.landscape.split(' ').map((p) => parseFloat(p) / 100)
  const width = Math.min(size.width, Math.round(size.height * 2)),
    height = Math.min(size.height, Math.max(1, Math.round(width / 2)))
  await figure(
    sharp(await readFile(file(cover))).extract({
      width,
      height,
      left: Math.round((size.width - width) * x),
      top: Math.round((size.height - height) * y),
    }),
    'Cover study · ' + cover.title,
    440,
  )
  for (const w of entry.works) {
    html.push('<h2>' + w.title + '</h2><p>' + w.alt + '</p>')
    const pixels = await readFile(file(w))
    await figure(sharp(pixels), 'Full image', 170)
    for (const tall of ratios) {
      const {
        x: left,
        y: top,
        width,
        height,
      } = initialFrame(w.variants.download, 9 / tall, w.portrait)
      await figure(
        sharp(pixels).extract({ left, top, width, height }),
        '9:' + tall + ' · ' + width + ' × ' + height,
        162,
      )
    }
  }
  html.push(
    '<h2>Public record</h2><pre>' + escape(JSON.stringify(entry, null, 2)) + '</pre></html>',
  )
  return html.join('\n')
}

export async function validateWebp(bytes, file) {
  const image = sharp(bytes, { failOn: 'warning' })
  const info = await image.metadata()
  if (
    info.width !== file.width ||
    info.height !== file.height ||
    bytes.length !== file.bytes ||
    info.format !== 'webp' ||
    info.exif ||
    info.icc ||
    info.xmp ||
    info.iptc ||
    info.hasAlpha ||
    bytes.readUInt32LE(16) + 20 + (bytes.readUInt32LE(16) % 2) !== bytes.length
  )
    throw Error('Invalid public image ' + file.url)
  await image.raw().toBuffer()
}
export async function validateFiles(entry, root) {
  const sums = []
  for (const file of filesOf(entry)) {
    const bytes = await readFile(join(root, file.url))
    await validateWebp(bytes, file)
    sums.push(digest(bytes))
  }
  return sums
}

export async function review(folder, source, root = process.cwd()) {
  const plan = await json(join(folder, 'selection.json'))
  validateSelection(plan)
  const assets = new Map()
  const stage = await mkdtemp(join(folder, 'review-'))
  try {
    if (source === 'audit') {
      if (
        plan.works.length !== 1 ||
        plan.works[0].slug !== 'holly-archer' ||
        plan.works[0].scene !== 3
      )
        throw Error('Audit only supports Holly Archer')
      assets.set(3, holly['holly-archer'])
    } else {
      const dir = join(stage, 'releases', plan.slug)
      await mkdir(dir, { recursive: true })
      await readScenes(source, plan, async (w, generated) => {
        const variants = {}
        for (const role of roles) {
          const { bytes, variant } = generated[role]
          const name = w.slug + '-v1-' + role + '.webp'
          await writeFile(join(dir, name), bytes, { flag: 'wx' })
          variants[role] = { ...variant, url: './releases/' + plan.slug + '/' + name }
        }
        assets.set(w.scene, variants)
      })
    }
    const entry = project(plan, assets)
    const entries = await json(join(root, index))
    const prior = entries.find((e) => e.release.id === plan.slug)
    if (prior && JSON.stringify(prior) !== JSON.stringify(entry))
      throw Error('Release ID already used')
    validateManifest(combine(manifest, prior ? entries : [...entries, entry]))
    const location = source === 'audit' ? join(root, 'public') : stage
    const hashes = await validateFiles(entry, location)
    const token = digest(JSON.stringify([entry, hashes, entries.filter((e) => e !== prior)])).slice(
      0,
      20,
    )
    const html = await proof(entry, location)
    const report = join(folder, 'review-' + token + '.html')
    await writeFile(report, html, { mode: 0o600 })
    return {
      entry,
      stage,
      report,
      token,
      hashes,
      bytes: filesOf(entry).reduce((s, v) => s + v.bytes, 0),
    }
  } catch (e) {
    await rm(stage, { recursive: true, force: true })
    throw e
  }
}

async function replaceIndex(root, entries) {
  const path = join(root, index)
  const data = await format(JSON.stringify(entries), {
    ...(await resolveConfig(path)),
    parser: 'json',
  })
  const tmp = path + '.local'
  await writeFile(tmp, data, { flag: 'wx' })
  try {
    await rename(tmp, path)
  } finally {
    await rm(tmp, { force: true })
  }
}

export async function activate(root, result, approval) {
  const { entry, hashes, stage } = result
  const slug = entry.release.slug
  const entries = await json(join(root, index))
  const prior = entries.find((e) => e.release.id === slug)
  const token = digest(JSON.stringify([entry, hashes, entries.filter((e) => e !== prior)])).slice(
    0,
    20,
  )
  if (approval !== 'APPROVE-' + token)
    throw Error('Review current files and confirm the exact review token')
  const pub = join(root, 'public')
  const dir = join(pub, 'releases', slug)
  const input = join(stage, 'releases', slug)
  const managed = existsSync(input)
  const next = prior ? entries : [...entries, entry]
  if (prior && JSON.stringify(prior) !== JSON.stringify(entry)) throw Error('Conflicting release')
  validateManifest(combine(manifest, next))
  let created = false
  try {
    if (managed) {
      if (!existsSync(dir)) {
        await mkdir(join(pub, 'releases'), { recursive: true })
        const tmp = await mkdtemp(join(root, '.release-'))
        try {
          for (const v of filesOf(entry))
            await writeFile(join(tmp, v.url.split('/').pop()), await readFile(join(stage, v.url)), {
              flag: 'wx',
            })
          await rename(tmp, dir)
          created = true
        } finally {
          await rm(tmp, { recursive: true, force: true })
        }
      }
      if ((await readdir(dir)).length !== filesOf(entry).length)
        throw Error('Unexpected public files')
    }
    if (JSON.stringify(await validateFiles(entry, pub)) !== JSON.stringify(hashes))
      throw Error('Files changed after review')
    validateAssets(combine(manifest, next), pub)
    if (!prior) await replaceIndex(root, next)
    return prior ? 'Already active' : 'Activated locally'
  } catch (e) {
    if (created) await rm(dir, { recursive: true, force: true })
    throw e
  }
}

export async function unpublish(root, slug, confirmation) {
  const entries = await json(join(root, index))
  const target = entries.find((e) => e.release.slug === slug)
  if (!target || confirmation !== 'REMOVE-' + slug || !/^[a-z][a-z0-9-]*$/.test(slug))
    throw Error('Unknown release or missing REMOVE confirmation')
  const next = entries.filter((e) => e !== target)
  validateManifest(combine(manifest, next))
  const dir = join(root, 'public/releases', slug)
  const managed = filesOf(target).every((v) => v.url.startsWith('./releases/' + slug + '/'))
  if (managed && existsSync(dir)) {
    const backup = await mkdtemp(join(root, '.release-'))
    if (
      (await readdir(dir)).some(
        (name) => !filesOf(target).some((v) => v.url === './releases/' + slug + '/' + name),
      )
    )
      throw Error('Unexpected public files')
    await rename(dir, join(backup, slug))
    try {
      validateAssets(combine(manifest, next), join(root, 'public'))
      await replaceIndex(root, next)
    } catch (e) {
      await rename(join(backup, slug), dir)
      throw e
    }
    await rm(backup, { recursive: true, force: true })
  } else {
    validateAssets(combine(manifest, next), join(root, 'public'))
    await replaceIndex(root, next)
  }
}

async function cli() {
  const [mode, arg, source, approval] = process.argv.slice(2)
  const root = await realpath('.')
  if (!['review', 'activate', 'unpublish'].includes(mode) || !arg)
    throw Error('See docs/publishing.md')
  const lock = join(root, '.release-lock.local')
  await mkdir(lock)
  try {
    if (mode === 'unpublish') return await unpublish(root, arg, source)
    const folder = await realpath(arg)
    for (const path of [
      folder,
      join(folder, 'selection.json'),
      ...(source === 'audit' ? [] : [resolve(source)]),
    ]) {
      const rel = relative(resolve(root, '..'), await realpath(path))
      if (!isAbsolute(rel) && !/^\.\.([/\\]|$)/.test(rel))
        throw Error('Keep private inputs outside the repository')
    }
    const result = await review(folder, source, root)
    try {
      const { entry, bytes, report, token } = result
      console.log(report, bytes, 'asset bytes')
      if (mode === 'review') console.log('After review: APPROVE-' + token)
      else
        console.log(await activate(root, result, approval), '#/collections/' + entry.release.slug)
    } finally {
      await rm(result.stage, { recursive: true, force: true })
    }
  } finally {
    await rm(lock, { recursive: true, force: true })
  }
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) await cli()
