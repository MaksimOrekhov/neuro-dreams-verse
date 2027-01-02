// Offline receiver only. No Studio receipt, network, public directory or activation.
import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { safeText, fields } from '../src/content/editorial.ts'
import { live } from '../src/content/live.ts'
import { validateDesktopCatalog } from '../src/desktopContract.ts'
import { checkFile } from './desktop-check.mjs'

const ledger = '.desktop.json'
const checksum = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex')

function files(edition) {
  return edition.works.flatMap((w) => [w.thumb, w.preview, ...Object.values(w.downloads)])
}

export function validatePublicDesktop(editions, { dryRun = false } = {}) {
  validateDesktopCatalog(live, editions, { sharedMedia: true })
  // A copied preview must never be accepted as a publishable static or database snapshot.
  if (!dryRun && editions.some((e) => e.version === 2 && !e.publication))
    throw Error('Premium QHD is dry-run only')
  for (const { release, works } of editions) {
    if (release.description !== undefined) safeText(release.description)
    for (const text of [release.title, release.id, release.slug]) safeText(text)
    for (const w of works) for (const text of [w.title, w.slug, w.alt]) safeText(text)
  }
}

// The ledger is private, including tombstones. Only snapshot and active assets
// are eligible for projection. A withdrawn identity cannot become another work.
function reserve(list, { id, slug }, owner) {
  const identity = owner ? { id, slug, owner } : { id, slug }
  const prior = list.find((x) => x.id === id || x.slug === slug)
  if (prior && !isDeepStrictEqual(prior, identity))
    throw Error('Reserved Desktop identity: ' + slug)
  if (!prior) list.push(identity)
}

function register(state) {
  for (const { release, works } of state.snapshot.editions) {
    reserve(state.releases, release)
    for (const work of works) reserve(state.works, work, release.id)
  }
}

async function load(root, initial = false) {
  const path = join(root, ledger)
  let info
  try {
    info = await lstat(path)
  } catch (e) {
    if (!initial || e.code !== 'ENOENT') throw e
    // Never reset an existing stage that has lost its identity ledger. A private
    // revision zero permits retry of a partial first import, but cannot be served.
    if ((await readdir(root)).some((name) => name !== '.desktop.lock'))
      throw Error('Expected empty Desktop stage or existing ledger', { cause: e })
    const state = {
      snapshot: { schemaVersion: 1, revision: '0', editions: [] },
      releases: [],
      works: [],
    }
    await replace(path, JSON.stringify({ state, sha256: checksum(state) }))
    return state
  }
  if (!info.isFile()) throw Error('Invalid Desktop ledger')
  const { state, sha256 } = JSON.parse(await readFile(path, 'utf8'))
  if (!state || sha256 !== checksum(state)) throw Error('Desktop ledger checksum mismatch')
  const { snapshot } = state
  fields(snapshot, 'schemaVersion revision editions')
  if (
    snapshot.schemaVersion !== 1 ||
    typeof snapshot.revision !== 'string' ||
    (!(initial && snapshot.revision === '0' && snapshot.editions.length === 0) &&
      !/^[1-9]\d{0,18}$/.test(snapshot.revision)) ||
    BigInt(snapshot.revision) > 9223372036854775807n
  )
    throw Error('Invalid Desktop revision')
  validatePublicDesktop(snapshot.editions)
  register(state)
  return state
}

// One metadata read fixes the revision. Recheck bytes on each downstream read,
// even if media changed after verification. Never expose a filesystem path API.
async function verified(root, snapshot) {
  const active = new Map()
  for (const file of snapshot.editions.flatMap(files)) {
    await checkFile(root, file)
    active.set(file.path, { ...file })
  }
  return {
    snapshot,
    async readFile(file) {
      const expected = active.get(file.path)
      if (!expected || expected.sha256 !== file.sha256) throw Error('Not active Desktop media')
      return checkFile(root, expected)
    },
  }
}

export async function readDesktopStage(root) {
  return verified(root, (await load(root)).snapshot)
}

async function replace(path, bytes) {
  const temp = path + '.' + randomUUID() + '.tmp'
  await writeFile(temp, bytes, { flag: 'wx' })
  try {
    await rename(temp, path)
  } finally {
    await unlink(temp).catch((e) => {
      if (e.code !== 'ENOENT') throw e
    })
  }
}

async function update(root, modify, initial = false) {
  const lock = join(root, '.desktop.lock')
  if (initial) await mkdir(root, { recursive: true })
  if (!(await lstat(root)).isDirectory()) throw Error('Invalid stage directory')
  await writeFile(lock, String(process.pid), { flag: 'wx' })
  try {
    const state = await load(root, initial)
    const snapshot = state.snapshot
    const before = structuredClone(snapshot.editions)
    await modify(state)
    validatePublicDesktop(snapshot.editions)
    register(state)
    await verified(root, snapshot)
    if (isDeepStrictEqual(before, snapshot.editions)) return snapshot
    if (BigInt(snapshot.revision) >= 9223372036854775807n) throw Error('Desktop revision overflow')
    snapshot.revision = String(BigInt(snapshot.revision) + 1n)
    await replace(join(root, ledger), JSON.stringify({ state, sha256: checksum(state) }))
    return snapshot
  } finally {
    await unlink(lock)
  }
}

export async function importDesktopEdition(root, path) {
  const edition = JSON.parse(await readFile(path, 'utf8'))
  validateDesktopCatalog(live, [edition])
  return update(
    root,
    async (state) => {
      const publicEdition = structuredClone(edition)
      const incoming = files(edition)
      const targets = files(publicEdition)
      for (const file of targets) file.path = 'media/' + file.sha256 + '.' + file.format
      const editions = state.snapshot.editions
      const index = editions.findIndex((e) => e.release.id === edition.release.id)
      if (index < 0) editions.push(publicEdition)
      else editions[index] = publicEdition
      validatePublicDesktop(editions)
      register(state)
      const media = join(root, 'media')
      await mkdir(media, { recursive: true })
      if (!(await lstat(media)).isDirectory()) throw Error('Invalid media directory')
      // Exact bytes are hashed and decoded before staging. Even an identical
      // import repairs a missing object without changing the catalog revision.
      for (const [i, file] of incoming.entries()) {
        const bytes = await checkFile(dirname(path), file)
        await replace(join(root, targets[i].path), bytes)
      }
    },
    true,
  )
}

export async function withdrawDesktopWork(root, id) {
  if (!Number.isSafeInteger(id) || id < 1) throw Error('Expected work ID')
  return update(root, ({ snapshot: { editions }, works }) => {
    if (!works.some((w) => w.id === id)) throw Error('Unknown Desktop work')
    const index = editions.findIndex((e) => e.release.members.includes(id))
    if (index < 0) return
    const entry = editions[index]
    const { release } = entry
    entry.works = entry.works.filter((w) => w.id !== id)
    release.members = release.members.filter((member) => member !== id)
    if (!release.members.length) editions.splice(index, 1)
    else if (release.cover === id) release.cover = release.members[0]
  })
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [action, root, value, ...rest] = process.argv.slice(2)
  let result
  if (action === 'describe' && !root)
    result = { desktopEdition: 1, localOnly: true, publish: false }
  else if (root && !rest.length && action === 'import' && value)
    result = await importDesktopEdition(root, value)
  else if (root && !rest.length && action === 'withdraw' && /^[1-9]\d*$/.test(value))
    result = await withdrawDesktopWork(root, Number(value))
  else if (root && !rest.length && action === 'verify' && value === undefined)
    result = (await readDesktopStage(root)).snapshot
  else
    throw Error(
      'Expected describe | import <stage> <edition.json> | withdraw <stage> <workId> | verify <stage>',
    )
  console.log(JSON.stringify(result))
}
