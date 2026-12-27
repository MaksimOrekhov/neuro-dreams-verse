import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join, isAbsolute } from 'node:path'
import { readFile, mkdir, mkdtemp, rename, rm, readdir } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import {
  Failure,
  checksum,
  digest,
  exists,
  free,
  format,
  idPattern,
  regular,
  requireSafe,
  size,
  verify,
  write,
} from '../backup/vault.mjs'
import { tables } from '../backup/snapshot.mjs'

const run = promisify(execFile)
const hash = z.string().regex(/^[a-f0-9]{64}$/)
const key = z.string().regex(idPattern).startsWith('v2-')
const blob = z.strictObject({ sha256: hash, bytes: z.number().int().positive() })
const index = z.strictObject({ v: z.literal(1), id: key, blobs: z.array(blob).min(1) })
const receipt = z.strictObject({
  index,
  storage: z.uuid(),
  created: z.iso.datetime(),
  recipient: hash,
  media: z.record(hash, blob),
  verified: z.iso.datetime(),
})
export const pin = (record) => digest(JSON.stringify(record.index))
export const bytes = (items) => items.reduce((n, f) => n + f.bytes, 0)
const file = (f) => f.sha256 + '.age'
const marker = (id) => key.parse(id) + '.json'
const mediaPath = (dir, d) =>
  join(dir, 'media', 'objects', d.slice(0, 2), d.slice(2, 4), d + '.webp')
const cap = 128 * 1024 ** 2
export async function bounded(path, limit = cap) {
  requireSafe((await regular(path)) <= limit, 'oversize')
  return readFile(path, 'utf8')
}
export async function atomic(path, value) {
  const next = path + '.' + randomUUID()
  await write(next, JSON.stringify(value))
  await rename(next, path)
}
export async function scratch(root, work) {
  const dir = await mkdtemp(join(root, '.transfer-'))
  try {
    return await work(dir)
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  }
}
export async function secretFile(path) {
  requireSafe(isAbsolute(path), 'credential_file')
  await regular(path)
  if (process.platform !== 'win32')
    requireSafe(!((await exists(path)).mode & 0o077), 'credential_permissions')
  return path
}
async function tool(name, args, code) {
  try {
    const result = await run(name, args, {
      windowsHide: true,
      timeout: 600000,
      killSignal: 'SIGKILL',
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        HOME: process.env.HOME,
        GOMAXPROCS: '2',
      },
    })
    return result.stdout
  } catch {
    throw new Failure(code)
  }
}
export async function retry(work) {
  for (let n = 0; ; n++) {
    try {
      return await work()
    } catch (e) {
      if (n === 2) throw e
      await delay(250 * 2 ** n)
    }
  }
}
export async function transport(config, remote) {
  await secretFile(config)
  requireSafe(/^[a-zA-Z0-9_]+:[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(remote), 'remote')
  const call = (...args) =>
    retry(() =>
      tool(
        'rclone',
        [
          '--config',
          config,
          '--retries',
          '1',
          '--low-level-retries',
          '1',
          '--timeout',
          '45s',
          '--contimeout',
          '5s',
          '--transfers',
          '2',
          '--checkers',
          '2',
          '--no-traverse',
          ...args,
        ],
        'transfer',
      ),
    )
  return {
    markers: async () =>
      (await call('lsf', remote, '--files-only', '--include', '*.json'))
        .trim()
        .split(/\r?\n/)
        .filter(Boolean)
        .sort(),
    upload: (path) => call('copy', path, remote, '--immutable', '--size-only'),
    commit: (path, id) =>
      call('copyto', path, remote + '/' + marker(id), '--immutable', '--size-only'),
    read: async (dir, id) => {
      const names = join(dir, 'list-' + randomUUID())
      await write(names, marker(id) + '\n')
      await call(
        'copy',
        remote,
        dir,
        '--files-from-raw',
        names,
        '--ignore-times',
        '--max-transfer',
        '128M',
      )
    },
    download: async (dir, items) => {
      const names = join(dir, 'list-' + randomUUID())
      await write(names, items.map(file).join('\n') + '\n')
      await call(
        'copy',
        remote,
        dir,
        '--files-from-raw',
        names,
        '--ignore-times',
        '--max-transfer',
        String(Math.ceil(bytes(items) / 1024 ** 2) + 1) + 'M',
      )
    },
    remove: (name) => {
      requireSafe(
        /^[a-f0-9]{64}\.age$/.test(name) ||
          (name.endsWith('.json') && idPattern.test(name.slice(0, -5))),
        'remote_name',
      )
      return call('deletefile', remote + '/' + name)
    },
  }
}
export async function history(root, storage) {
  const result = []
  for (const name of await readdir(root)) {
    if (!name.endsWith('.receipt')) continue
    const { record, seal } = JSON.parse(await bounded(join(root, name)))
    requireSafe(digest(JSON.stringify(record)) === seal, 'receipt_checksum')
    const r = receipt.parse(record)
    requireSafe(name === r.index.id + '.receipt' && r.storage === storage, 'mixed_storage')
    result.push(r)
  }
  return result.sort((a, b) => b.created.localeCompare(a.created))
}
async function room(dir, n) {
  requireSafe(Number.isSafeInteger(n) && (await free(dir)) > n + 64 * 1024 ** 2, 'space')
}
// Ordered payloads. The remote has no SQL names, plaintext hashes or user identifiers.
function files(m, dir) {
  requireSafe(
    m.version === 2 &&
      JSON.stringify(Object.keys(m.tables)) ===
        JSON.stringify(tables(!!m.tables.rehearsal, !!m.tables.catalog_origin)),
    'schema',
  )
  return [
    join(dir, 'manifest.json'),
    ...Object.keys(m.tables).map((t) => join(dir, t + '.copy')),
    ...m.objects.map((o) => mediaPath(dir, o.sha256)),
  ]
}
export async function seal(root, id, recipient, dir, storage) {
  requireSafe(/^age1[a-z0-9]{50,4096}$/.test(recipient), 'recipient')
  const m = await verify(root, key.parse(id), tables)
  requireSafe(m.storage === storage, 'mixed_storage')
  const fingerprint = digest(recipient)
  const records = await history(root, storage)
  requireSafe(!records.some((r) => r.index.id === id), 'already_synced')
  const previous = records.find((r) => r.recipient === fingerprint)
  await room(
    dir,
    2 * size(m) + 2 * Buffer.byteLength(JSON.stringify(m)) + 2048 * (m.objects.length + 40),
  )
  const upload = join(dir, 'out')
  await mkdir(upload)
  const blobs = [],
    media = {}
  const paths = files(m, join(root, id))
  let sent = 0
  for (const [i, path] of paths.entries()) {
    const object = m.objects[i - 1 - Object.keys(m.tables).length]
    let item = object && previous?.media[object.sha256]
    if (!item) {
      const temp = join(dir, 'encrypting')
      await tool('age', ['-r', recipient, '-o', temp, path], 'encryption')
      item = await checksum(temp)
      await rename(temp, join(upload, file(item)))
      sent += item.bytes
    }
    blobs.push(item)
    if (object) media[object.sha256] = item
  }
  // Reject changes to a generation during encryption.
  requireSafe(JSON.stringify(await verify(root, id, tables)) === JSON.stringify(m), 'changed')
  const draft = {
    // Serialize the same field order on both sides of the receipt boundary.
    index: index.parse({ v: 1, id, blobs }),
    recipient: fingerprint,
    storage,
    created: m.created,
    media,
  }
  requireSafe(Buffer.byteLength(JSON.stringify(draft)) < cap, 'oversize')
  await write(join(dir, marker(id)), JSON.stringify(draft.index))
  return { draft, upload, sent }
}
async function readBlobs(remote, dir, items) {
  await room(dir, bytes(items))
  await remote.download(dir, items)
  for (const item of items) {
    const value = await checksum(join(dir, file(item)))
    requireSafe(item.bytes === value.bytes && item.sha256 === value.sha256, 'remote_checksum')
  }
}
async function readIndex(remote, dir, id, expected) {
  hash.parse(expected)
  await remote.read(dir, id)
  const raw = await bounded(join(dir, marker(id)))
  requireSafe(digest(raw) === expected, 'receipt_mismatch')
  const stored = index.parse(JSON.parse(raw))
  requireSafe(stored.id === id, 'invalid_id')
  return stored
}
export async function validateRemote(remote, dir, r) {
  const stored = await readIndex(remote, dir, r.index.id, pin(r))
  await readBlobs(remote, dir, stored.blobs)
  return {
    id: stored.id,
    pin: pin(r),
    bytes: bytes(stored.blobs),
    verified: new Date().toISOString(),
  }
}
export async function ship(root, remote, dir, { draft, upload, sent }) {
  const id = draft.index.id
  const started = performance.now()
  await remote.upload(upload)
  const transferMs = performance.now() - started
  const check = performance.now()
  const back = join(dir, 'back')
  await mkdir(back)
  await readBlobs(remote, back, draft.index.blobs)
  // The marker is the last PUT. Promotion to trusted history requires a matching GET.
  await remote.commit(join(dir, marker(id)), id)
  await readIndex(remote, back, id, pin(draft))
  const r = receipt.parse({ ...draft, verified: new Date().toISOString() })
  await atomic(join(root, id + '.receipt'), { record: r, seal: digest(JSON.stringify(r)) })
  return {
    id,
    pin: pin(r),
    verified: r.verified,
    created: r.created,
    sent,
    total: bytes(r.index.blobs),
    transferMs,
    verifyMs: performance.now() - check,
  }
}
export async function sync(root, remote, id, recipient, storage) {
  return scratch(root, async (dir) => {
    const t = performance.now()
    const sealed = await seal(root, id, recipient, dir, storage)
    const encryptMs = performance.now() - t
    return { ...(await ship(root, remote, dir, sealed)), encryptMs }
  })
}
export async function retrieve(root, remote, id, expected, identity, storage) {
  await secretFile(identity)
  requireSafe(!(await exists(join(root, key.parse(id)))), 'exists')
  return scratch(root, async (dir) => {
    const stored = await readIndex(remote, dir, id, expected)
    await room(dir, 2 * bytes(stored.blobs))
    await readBlobs(remote, dir, stored.blobs)
    const target = join(dir, id)
    await mkdir(target)
    const open = (i, path) =>
      tool(
        'age',
        ['-d', '-i', identity, '-o', path, join(dir, file(stored.blobs[i]))],
        'decryption',
      )
    const manifest = join(target, 'manifest.json')
    await open(0, manifest)
    const raw = await bounded(manifest, 64 * 1024 ** 2)
    const m = format.parse(JSON.parse(raw))
    requireSafe(m.id === id && m.storage === storage, 'binding')
    const paths = files(m, target)
    requireSafe(paths.length === stored.blobs.length, 'inventory')
    await mkdir(join(target, 'media', 'staging'), { recursive: true })
    await write(join(target, 'media', '.ndv-media'), 'ndv:1:' + storage + '\n')
    for (const obj of m.objects)
      await mkdir(join(mediaPath(target, obj.sha256), '..'), { recursive: true })
    const dumps = Object.values(m.tables)
    for (let i = 1; i < paths.length; i++) {
      await open(i, paths[i])
      // Some age CLIs open -o lazily. Only an authenticated empty COPY may lack a file.
      if (dumps[i - 1]?.bytes === 0 && !(await exists(paths[i]))) await write(paths[i], '')
    }
    await write(join(target, 'COMPLETE'), digest(raw))
    await verify(dir, id, tables)
    await rename(target, join(root, id))
    return { id, revision: m.revision, objects: m.objects.length, bytes: size(m) }
  })
}
