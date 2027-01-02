import { themes } from '../src/content/schema.ts'
import { capability, premiumMethod } from './premium-qhd.mjs'
import { randomUUID } from 'node:crypto'
import { link, lstat, mkdir, readdir, rename, rmdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual as same } from 'node:util'
import { git, history, reject } from './identity.mjs'
import {
  candidate,
  checkEntries,
  digest,
  files,
  publicFile,
  repository,
  serialize,
  sizes,
} from './desktop-public.mjs'
import { premiumPublication, validateDesktopCatalog } from '../src/desktopContract.ts'

const path = 'app/desktop/catalog.json'
const empty = { schemaVersion: 1, revision: '0', editions: [] }
const exists = async (file) =>
  lstat(file).catch((e) => {
    if (e.code !== 'ENOENT') throw e
  })
const stale = () =>
  reject('STALE_BASE', 'base', null, true, 'Refresh the clean checkout and review again.')
const conflict = () =>
  reject('IDENTITY_CONFLICT', 'catalog', null, false, 'An active or retired identity is reserved.')

// Full history includes merge resolutions and withdrawn entries. The content
// projection gives the same reservation to concurrent reviews of the same art.
export function ledger(root, ref) {
  const mobile = history(root, ref, { identitiesOnly: true })
  const log = git(
    root,
    'log',
    '--full-history',
    '-m',
    '--format=%H',
    '--diff-filter=AM',
    ref,
    '--',
    ':/' + path,
  )
  const snapshots = [...new Set(log.split(/\s+/).filter(Boolean))].map((sha) =>
    JSON.parse(git(root, 'show', sha + ':' + path)),
  )
  const pinned = git(root, 'ls-tree', ref, '--', ':/' + path)
    ? JSON.parse(git(root, 'show', ref + ':' + path))
    : empty
  const reserved = new Map()
  for (const snapshot of [...snapshots, pinned]) {
    if (
      BigInt(snapshot.revision) > BigInt(pinned.revision) ||
      (snapshot.revision === pinned.revision && !same(snapshot, pinned))
    )
      stale()
    for (const entry of snapshot.editions) {
      const prior = reserved.get(entry.release.id)
      if (prior && !same(prior, entry)) conflict()
      reserved.set(entry.release.id, entry)
    }
  }
  function check(entries, dryRun = false) {
    try {
      validateDesktopCatalog(
        { works: mobile.flatMap((e) => e.works), releases: mobile.map((e) => e.release) },
        entries,
        { sharedMedia: true },
      )
      checkEntries(entries, { dryRun })
    } catch {
      conflict()
    }
  }
  check([...reserved.values()])
  return {
    pinned,
    append(entry, dryRun = false) {
      const current = pinned.editions.find((e) => e.release.id === entry.release.id)
      if (current && same(current, entry)) return pinned
      check([...reserved.values(), entry], dryRun)
      const revision = String(BigInt(pinned.revision) + 1n)
      if (BigInt(revision) > 9223372036854775807n) reject('INVALID_CATALOG', 'revision')
      return { schemaVersion: 1, revision, editions: [...pinned.editions, entry] }
    },
  }
}

export async function inspectTree(dir, snapshot, partial = []) {
  const stat = await exists(dir)
  if (stat && !stat.isDirectory()) reject('INVALID_CATALOG', 'desktop')
  const actual =
    stat && (await exists(join(dir, 'catalog.json'))) ? (await repository(dir)).snapshot : empty
  if (!same(actual, snapshot)) stale()
  if (!stat) return
  const allowed = new Set([...snapshot.editions, ...partial].flatMap(files).map((f) => f.path))
  for (const name of await readdir(dir)) {
    if (name === 'catalog.json') continue
    const media = join(dir, name)
    if (name !== 'media' || !(await lstat(media)).isDirectory())
      reject('INVALID_CATALOG', 'desktop')
    for (const file of await readdir(media))
      if (!allowed.has('media/' + file)) reject('UNEXPECTED_FILE', 'media')
  }
}

// A release changes one edition. A separate rollback can remove one
// complete edition. The remaining records and all shared media are immutable.
export async function gateDesktop(root, base, tip, paths) {
  const prior = ledger(root, base)
  const { pinned: next } = ledger(root, tip)
  await inspectTree(join(root, 'desktop'), next)
  const before = prior.pinned.editions
  if (next.editions.length > before.length) {
    if (!same(prior.append(next.editions.at(-1)), next)) conflict()
  } else {
    const kept = before.filter((e) => next.editions.some((n) => same(n, e)))
    if (
      kept.length !== before.length - 1 ||
      !same(kept, next.editions) ||
      BigInt(next.revision) !== BigInt(prior.pinned.revision) + 1n
    )
      conflict()
  }
  const names = (entries) => new Set(entries.flatMap(files).map((f) => 'app/desktop/' + f.path))
  const a = names(before),
    b = names(next.editions)
  const expected = [path, ...[...a].filter((p) => !b.has(p)), ...[...b].filter((p) => !a.has(p))]
  if (!same([...paths].sort(), expected.sort())) reject('INVALID_CATALOG', 'delta')
  return next.editions.length > before.length ? 'append' : 'withdraw'
}

// Never overwrite an existing object. A failed transfer can leave verified
// objects, but the only visibility switch is the final catalog rename.
async function install(dir, source, next, prior, lock, guard) {
  await mkdir(join(dir, 'media'), { recursive: true })
  for (const file of files(source.entry)) {
    const target = join(dir, file.path)
    if (await exists(target)) await publicFile(dir, file)
    else {
      const tmp = join(lock, randomUUID())
      await writeFile(tmp, await source.readFile(file), { flag: 'wx' })
      try {
        await link(tmp, target)
      } finally {
        await unlink(tmp)
      }
    }
  }
  const tmp = join(lock, randomUUID())
  await writeFile(tmp, serialize(next), { flag: 'wx' })
  try {
    await inspectTree(dir, prior, [source.entry])
    guard()
    await rename(tmp, join(dir, 'catalog.json'))
  } finally {
    if (await exists(tmp)) await unlink(tmp)
  }
}

export async function desktop(q, folder, { root, head, openPreview, operations }) {
  const op = q.operation
  const premium = q.desktopVersion === 2
  const publish = premium && q.mode === 'publish'
  const dryRun = process.env.NDV_DESKTOP_PREMIUM_DRY_RUN === '1'
  const enabled = publish ? !dryRun && process.env.NDV_DESKTOP_PREMIUM_PUBLISH === '1' : dryRun
  if (q.desktopVersion !== 1 && !(premium && enabled))
    reject(
      'UNSUPPORTED_VERSION',
      'desktopVersion',
      null,
      false,
      'Check Desktop capabilities. Do not downgrade Premium to Native.',
    )
  if (premium && !publish && op === 'activate') reject('DRY_RUN_ONLY', 'desktopVersion')
  const activate = op === 'activate'
  const keys = ['version', 'operation', 'orientation', 'desktopVersion']
  if (publish) keys.push('mode')
  if (activate) keys.push('base', 'approval')
  if (op === 'review') {
    keys.push('preview')
    if (typeof q.preview !== 'boolean') reject('INVALID_REQUEST', 'preview')
  }
  if (Object.keys(q).length !== keys.length || keys.some((k) => !Object.hasOwn(q, k)))
    reject('INVALID_REQUEST', 'request')
  const protocol = {
    orientation: 'desktop',
    desktopVersion: q.desktopVersion,
    ...(premium ? { dryRun: !publish, capability } : {}),
    ...(publish ? { mode: 'publish', publication: premiumPublication } : {}),
  }
  if (op === 'capabilities')
    return {
      ...protocol,
      operations: premium && !publish ? operations.filter((x) => x !== 'activate') : operations,
      format: 'Desktop Edition v' + q.desktopVersion,
      pngWidths: sizes,
      optional: ['uhd'],
      releaseMetadata: {
        capability: 'desktop.releaseMetadata.v1',
        descriptionMax: 300,
        themes,
        unique: true,
      },
      methods: [
        ...(premium ? [premiumMethod] : []),
        'original',
        'lanczos3',
        'RealESRGAN_x4plus_anime_6B-x4-lanczos3',
      ],
      provenance: premium ? 'cleaned-qhd-v2' : 'cleaned-qhd-v1',
      withdraw: false,
    }
  const base = head(root)
  const guard = () => {
    if (
      head(root) !== base ||
      (activate && q.base !== base) ||
      git(root, 'status', '--porcelain', '--', 'src/content/published.json')
    )
      stale()
  }
  guard()
  const dir = join(root, 'desktop')
  const lock = join(root, '.release-lock.local')
  if (activate) await mkdir(lock)
  try {
    const { pinned, append } = ledger(root, base)
    if (op === 'status') {
      await inspectTree(dir, pinned)
      guard()
      return {
        ...protocol,
        base,
        localOnly: true,
        revision: pinned.revision,
        releases: pinned.editions.map((e) => e.release.id),
        catalogSha256: digest(serialize(pinned)),
      }
    }
    const source = await candidate(folder, q.desktopVersion, publish)
    const { entry } = source
    if (publish) entry.publication = premiumPublication
    const next = append(entry, premium && !publish)
    const catalogSha256 = digest(serialize(next))
    const reviewId = digest(
      JSON.stringify([q.version, protocol, base, source.fingerprint, catalogSha256, entry]),
    )
    if (activate && q.approval !== 'APPROVE-' + reviewId)
      reject('STALE_REVIEW', 'approval', null, true, 'Review the changed Desktop package.')
    const data = {
      ...protocol,
      base,
      reviewId,
      entry,
      catalogSha256,
      revision: next.revision,
      paths: ['desktop/catalog.json', ...new Set(files(entry).map((f) => 'desktop/' + f.path))],
    }
    const ready =
      activate &&
      (await exists(join(dir, 'catalog.json'))) &&
      same((await repository(dir)).snapshot, next)
    await inspectTree(dir, ready ? next : pinned, [entry])
    if (q.preview) {
      // Preview media are identical, but a saved preview is not a release.
      const snapshot = publish ? structuredClone(next) : next
      if (publish && next !== pinned) delete snapshot.editions.at(-1).publication
      data.preview = await openPreview({
        root,
        desktop: {
          snapshot,
          readFile: (f) =>
            files(entry).some((x) => x.path === f.path) ? source.readFile(f) : publicFile(dir, f),
        },
      })
    }
    guard()
    if (activate) {
      if (!ready) await install(dir, source, next, pinned, lock, guard)
      data.state = next === pinned ? 'existing' : 'activated'
    }
    return data
  } finally {
    if (activate) await rmdir(lock)
  }
}
