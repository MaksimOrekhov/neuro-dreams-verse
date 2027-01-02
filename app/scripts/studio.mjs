import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, realpath, readFile, writeFile, rm, copyFile } from 'node:fs/promises'
import { join, relative, isAbsolute, resolve, basename } from 'node:path'
import { pathToFileURL } from 'node:url'
import { text } from 'node:stream/consumers'
import { themes, themeDescriptions, roles } from '../src/content/schema.ts'
import { fields } from '../src/content/editorial.ts'
import { manifest } from '../src/content/manifest.ts'
import { combine } from '../src/content/live.ts'
import { colors, lighting, hair } from '../src/filters.ts'
import { limits, ratios } from '../src/mediaLimits.ts'
import { initialFrame } from '../src/fit.ts'
import { assign, git, history, reject } from './identity.mjs'
import { review, activate } from './release.mjs'
import { validateAssets } from './validateAssets.ts'

const digest = (data) => createHash('sha256').update(data).digest('hex')
const capabilities = {
  themes,
  themeDescriptions,
  collectionThemes: {
    field: 'themes',
    primary: 'theme',
    primaryFirst: true,
    unique: true,
    legacy: { Myth: 'Mythology' },
  },
  colors,
  lighting,
  hair,
  mobileScenery: {
    capability: 'mobile.scenery.v1',
    field: 'works[].content',
    value: 'scenery',
    omit: ['hair', 'characterId'],
  },
  limits,
  ratios,
  format: 'NS-007',
  maxSceneBytes: 96 * 1024 ** 2,
  focus: '[x,y] in 0..1 rounded to percent',
  text: 'English, 1..300, editorial only',
  slug: '^[a-z][a-z0-9-]{0,59}$',
  asset: './releases/{release}/{work}-v1-{role}.webp',
  roles,
  operations: ['capabilities', 'status', 'prepare', 'review', 'validate', 'activate'],
  withdraw: false,
}
const revision = (root) => git(root, 'rev-parse', 'HEAD')
export function describe(work) {
  const size = work.variants.download
  return {
    id: work.id,
    crops: ratios.map((tall) => {
      const frame = initialFrame(size, 9 / tall, work.portrait)
      const y = (parseFloat(work.portrait.split(' ')[1]) / 100) * size.height
      return {
        ratio: '9:' + tall,
        ...frame,
        undersized: frame.width < 1080,
        clockRisk: (y - frame.y) / frame.height < 0.32,
      }
    }),
  }
}
async function inspect(result, entries, root) {
  const used = new Set()
  for (const w of combine(
    manifest,
    entries.filter((e) => e.release.slug !== result.entry.release.slug),
  ).works)
    used.add(digest(await readFile(join(root, 'public', w.variants.download.url))))
  const assets = []
  for (const w of result.entry.works) {
    for (const role of roles) {
      const file = w.variants[role]
      const sha256 = result.hashes[assets.length]
      if (role === 'download') {
        if (used.has(sha256))
          reject(
            'DUPLICATE_IMAGE',
            'works',
            null,
            false,
            'Skip this image or reuse the existing public link.',
          )
        used.add(sha256)
      }
      assets.push({ url: file.url, bytes: file.bytes, sha256 })
    }
  }
  return assets
}
async function outside(root, path) {
  const resolved = await realpath(path)
  const rel = relative(resolve(root, '..'), resolved)
  if (!isAbsolute(rel) && !/^\.\.([/\\]|$)/.test(rel)) reject('PRIVATE_LOCATION', 'workspace')
  return resolved
}
async function run(
  q,
  folder,
  { root = process.cwd(), head = revision, previous = history, openPreview } = {},
) {
  if (q?.version !== 1) reject('UNSUPPORTED_VERSION', 'version')
  const op = q.operation
  if (op === 'withdraw')
    reject('NOT_ENABLED', 'operation', null, false, 'Use a separately reviewed manual withdrawal.')
  if (!capabilities.operations.includes(op)) reject('UNKNOWN_OPERATION', 'operation')
  if (Object.hasOwn(q, 'orientation')) {
    if (q.orientation !== 'desktop') reject('UNSUPPORTED_ORIENTATION', 'orientation')
    root = await realpath(root)
    if (!['capabilities', 'status'].includes(op)) {
      if (!folder || !isAbsolute(folder)) reject('PRIVATE_LOCATION', 'workspace')
      folder = await outside(root, folder)
    }
    const { desktop } = await import('./studio-desktop.mjs')
    return desktop(q, folder, { root, head, openPreview, operations: capabilities.operations })
  }
  if (op === 'capabilities') {
    fields(q, 'version operation')
    return capabilities
  }
  root = await realpath(root)
  const base = head(root)
  const entries = JSON.parse(await readFile(join(root, 'src/content/published.json'), 'utf8'))
  validateAssets(combine(manifest, entries), join(root, 'public'))
  if (op === 'status') {
    fields(q, 'version operation')
    return { base, localOnly: true, releases: entries.map((e) => e.release.id) }
  }
  const commit = op === 'activate'
  fields(
    q,
    'version operation draft' + (commit ? ' base approval' : op === 'review' ? ' preview' : ''),
  )
  if (op === 'review' && typeof q.preview !== 'boolean') reject('INVALID_REQUEST', 'preview')
  if (commit && q.base !== base)
    reject('STALE_BASE', 'base', null, true, 'Refresh main and repeat review.')
  if (!folder || !isAbsolute(folder)) reject('PRIVATE_LOCATION', 'workspace')
  folder = await outside(root, folder)
  const source = await outside(root, join(folder, 'selected.zip'))
  const lock = join(folder, '.busy')
  await mkdir(lock)
  try {
    const catalogLock = join(root, '.release-lock.local')
    if (commit) await mkdir(catalogLock)
    try {
      const { plan, save } = await assign(folder, q.draft, entries, previous(root))
      const temp = await mkdtemp(join(folder, 'private-'))
      try {
        await writeFile(join(temp, 'selection.json'), JSON.stringify(plan), { mode: 0o600 })
        const result = await review(temp, source, root)
        const { entry, bytes, report, token } = result
        const assets = await inspect(result, entries, root)
        const reviewId = digest(JSON.stringify([1, base, token, entry, assets]))
        const data = {
          base,
          reviewId,
          entry,
          assets,
          bytes,
          frames: entry.works.map(describe),
          report: basename(report),
        }
        if (head(root) !== base) reject('STALE_BASE', 'base', null, true, 'Review current main.')
        if (commit) {
          if (q.approval !== 'APPROVE-' + reviewId)
            reject('STALE_REVIEW', 'approval', null, true, 'Review the changed candidate.')
          data.state = await activate(root, result, 'APPROVE-' + token)
        } else {
          await save()
          await copyFile(report, join(folder, data.report))
          if (q.preview) data.preview = await openPreview({ root, entries, result })
        }
        return data
      } finally {
        await rm(temp, { recursive: true, force: true })
      }
    } finally {
      if (commit) await rm(catalogLock, { recursive: true, force: true })
    }
  } finally {
    await rm(lock, { recursive: true, force: true })
  }
}
export async function handle(request, folder, options) {
  try {
    return { version: 1, ok: true, data: await run(request, folder, options) }
  } catch (e) {
    if (request?.orientation === 'desktop' && !e.detail) {
      const busy = e.code === 'EEXIST'
      return {
        version: 1,
        ok: false,
        error: {
          code: busy ? 'BUSY' : e.code === 'ENOENT' ? 'MISSING_FILE' : 'INVALID_REQUEST',
          field: 'desktop',
          scene: null,
          retryable: busy,
          remediation: busy
            ? 'Wait for the other operation.'
            : 'Check desktop workspace, catalog and full Git checkout.',
        },
      }
    }
    const code =
      e.code === 'ENOENT' || /missing from ZIP/.test(e.message)
        ? 'MISSING_FILE'
        : e.code === 'EEXIST'
          ? 'BUSY'
          : /ZIP|PNG|archive|central directory|still PNG/i.test(e.message)
            ? 'UNSUPPORTED_SOURCE'
            : /Release ID already used/.test(e.message)
              ? 'IDENTITY_CONFLICT'
              : /Unsafe|only the required|quality labels/.test(e.message)
                ? 'UNSAFE_METADATA'
                : 'INVALID_REQUEST'
    return {
      version: 1,
      ok: false,
      error: e.detail ?? {
        code,
        field:
          code === 'MISSING_FILE' || code === 'UNSUPPORTED_SOURCE' ? 'selected.zip' : 'request',
        scene: null,
        retryable: code === 'BUSY',
        remediation:
          code === 'BUSY'
            ? 'Wait for the other operation.'
            : 'Check checkout, selection, archive and public fields.',
      },
    }
  }
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const input = await text(process.stdin)
  let request
  try {
    request = JSON.parse(input)
  } catch {
    request = { version: 1 }
  }
  const response = await handle(request, process.argv[2], {
    openPreview: async (args) => (await import('./studio-preview.mjs')).openPreview(args),
  })
  console.log(JSON.stringify(response))
  if (!response.ok) process.exitCode = 1
}
