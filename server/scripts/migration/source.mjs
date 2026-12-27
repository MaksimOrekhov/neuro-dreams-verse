import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { manifest } from '../../../app/src/content/manifest.ts'
import { validateEditorial } from '../../../app/src/content/editorial.ts'
import { publicCatalog } from '../../../app/src/content/publicCatalog.ts'
import { roles } from '../../../app/src/content/schema.ts'
import { hash, inspect, publicRoot, recheckMedia } from '../catalog/source.mts'
import { mediaUrl } from '../../src/media/url.ts'
import { maxBytes } from '../../src/media/storage.ts'
import { limits } from '../../../app/src/mediaLimits.ts'

const repository = fileURLToPath(new URL('../../../', import.meta.url))
const path = 'app/src/content/published.json'
const current = () => JSON.parse(readFileSync(repository + path, 'utf8'))
export function requireMatch(ok, code) {
  if (!ok) throw Object.assign(Error(code), { reason: code })
}

// As in Studio's identity.history, visit removed publications too. Store each
// edition body once, retaining the ordered membership of each Git revision.
export function exportHistory() {
  const git = (...args) =>
    execFileSync('git', ['--no-optional-locks', ...args], {
      cwd: repository,
      encoding: 'utf8',
      maxBuffer: 128 * 1024 ** 2,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim()
  requireMatch(git('rev-parse', '--is-shallow-repository') === 'false', 'full_history_required')
  const checkout = git('rev-parse', 'HEAD')
  const paths = ['app/src/content', 'app/public/releases']
  const revision = git('log', '-1', '--format=%H', checkout, '--', ...paths)
  const check = () => {
    requireMatch(
      git('rev-parse', 'HEAD') === checkout &&
        !git('diff', '--name-only', checkout, '--', ...paths) &&
        !git('ls-files', '--others', '--', ...paths),
      'dirty_source',
    )
  }
  check()
  const bodies = {}
  const commits = git('log', '--reverse', '--format=%H', '--diff-filter=AM', checkout, '--', path)
  requireMatch(commits, 'missing_history')
  const history = commits.split(/\s+/).map((commit) => {
    const entries = JSON.parse(git('show', commit + ':' + path))
    const editions = entries.map((e) => {
      const key = hash(e)
      bodies[key] = e
      return key
    })
    return { commit, editions }
  })
  const archive = { revision, history, bodies, approved: current().map((e) => hash(e)) }
  check()
  return { archive, check, checkout }
}

export function ledger(data, prior = []) {
  const names = new Map(),
    slugs = new Map(),
    numbers = new Map()
  for (const snapshot of [...prior, data]) {
    for (const kind of ['works', 'releases'])
      for (const item of snapshot[kind]) {
        const row = {
          kind,
          public_id: String(item.id),
          slug: item.slug,
          release_number: kind === 'works' ? null : item.number,
        }
        const id = kind + ':' + row.public_id,
          slug = kind + ':' + row.slug
        requireMatch(!names.has(id) || hash(names.get(id)) === hash(row), 'historical_id_conflict')
        requireMatch(!slugs.has(slug) || slugs.get(slug) === id, 'historical_slug_conflict')
        if (kind === 'releases') {
          requireMatch(
            Number.isSafeInteger(item.number) &&
              item.number > 0 &&
              item.number <= 2147483647 &&
              (!numbers.has(item.number) || numbers.get(item.number) === id),
            'historical_number_conflict',
          )
          numbers.set(item.number, id)
        } else requireMatch(Number.isSafeInteger(item.id) && item.id >= 0, 'historical_id_conflict')
        slugs.set(slug, id)
        names.set(id, row)
      }
  }
  const active = new Set(
    ['works', 'releases'].flatMap((kind) => data[kind].map((item) => kind + ':' + item.id)),
  )
  const reserved = [...names].filter(([key]) => !active.has(key)).map(([, row]) => row)
  const nextId = [...names.values()].reduce(
    (n, r) => (r.kind === 'works' && BigInt(r.public_id) >= n ? BigInt(r.public_id) + 1n : n),
    0n,
  )
  return { identities: [...names.values()], reserved, nextId: String(nextId) }
}

export async function inspectSource({
  data,
  archive,
  prior = [],
  root = publicRoot,
  check = () => {},
}) {
  const ids = ledger(data, prior)
  const source = await inspect(data, root)
  const rows = [],
    objects = new Map()
  let logicalBytes = 0
  for (const work of source.data.works) {
    const original = work.variants.download
    for (const role of roles) {
      const f = source.media.get(work.variants[role].url)
      requireMatch(f.bytes <= maxBytes && f.width * f.height <= limits.master, 'media_limit')
      // Allow one output pixel of rounding along either axis.
      requireMatch(
        Math.abs(f.width * original.height - f.height * original.width) <=
          Math.max(original.height, original.width),
        'aspect_ratio',
      )
      const url = mediaUrl(work.id, role, f.version, f.sha256)
      rows.push({ work_id: String(work.id), role, version: f.version, sha256: f.sha256, url })
      objects.set(f.sha256, f)
      logicalBytes += f.bytes
    }
  }
  const bytes = [...objects.values()].reduce((n, f) => n + f.bytes, 0)
  const summary = {
    revision: archive.revision,
    history: hash(archive),
    historyRevisions: archive.history.length,
    digest: source.digest,
    works: data.works.length,
    collections: data.releases.length,
    nextId: ids.nextId,
    reserved: ids.reserved.length,
    identities: hash(ids.identities),
    variants: rows.length,
    files: source.media.size,
    unique: objects.size,
    logicalBytes,
    bytes,
    savedBytes: logicalBytes - bytes,
    checksums: [...source.media.values()],
  }
  return {
    ...source,
    ...ids,
    archive,
    root,
    objects,
    rows,
    summary,
    check: () => {
      check()
      recheckMedia(source.media, root)
    },
  }
}

export async function approved(input = exportHistory()) {
  const { archive, check } = input
  const entries = current()
  validateEditorial(entries)
  requireMatch(
    hash(archive.approved) === hash(entries.map((e) => hash(e))) &&
      archive.approved.every((k) => Object.hasOwn(archive.bodies, k)),
    'history_mismatch',
  )
  for (const version of archive.history) {
    const list = version.editions.map((key) => archive.bodies[key])
    validateEditorial(list)
    requireMatch(
      list.every((e, i) => hash(e) === version.editions[i]),
      'history_mismatch',
    )
  }
  const data = publicCatalog(entries)
  requireMatch(
    data.works.every((w) => roles.every((r) => w.variants[r].url.startsWith('./releases/'))),
    'non_public_asset',
  )
  const prior = [
    manifest,
    ...Object.values(archive.bodies).map((e) => ({ works: e.works, releases: [e.release] })),
  ]
  return inspectSource({ data, archive, prior, check })
}
