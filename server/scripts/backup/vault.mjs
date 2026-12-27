import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import {
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  statfs,
  unlink,
} from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve, isAbsolute, relative } from 'node:path'
import { z } from 'zod'
import { hashes } from '../../src/db/plan.ts'
import { LocalStorage } from '../../src/media/local.ts'
import { maxBytes } from '../../src/media/storage.ts'

export class Failure extends Error {}
export function requireSafe(ok, code) {
  if (!ok) throw new Failure(code)
}
export const digest = (data) => createHash('sha256').update(data).digest('hex')
export const idPattern = /^v[12]-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
export const id = () => 'v2-' + randomUUID()
const sha = z.string().regex(/^[a-f0-9]{64}$/)
const integer = z.number().int().nonnegative()
const record = z.strictObject({ bytes: integer, sha256: sha })
const legacy = z.strictObject({
  version: z.literal(1),
  id: z.string().regex(idPattern),
  created: z.iso.datetime(),
  app: z.string().regex(/^[\d.]+$/),
  postgres: z.number().int().positive(),
  schema: integer,
  migrations: z.array(sha),
  storage: z.uuid(),
  revision: z.string().regex(/^[1-9]\d*$/),
  sequence: z.string().regex(/^[1-9]\d*$/),
  tables: z.record(z.string(), record.extend({ rows: integer })),
  objects: z.array(record.extend({ bytes: z.number().int().positive().max(maxBytes) })),
  databaseBytes: integer,
})
const locale = z.string().max(256)
export const format = z
  .discriminatedUnion('version', [
    legacy,
    legacy.extend({
      version: z.literal(2),
      serialization: z.literal(2),
      fingerprint: z.union([z.literal(1), z.literal(2)]),
      portableState: sha,
      legacyOrder: z.record(z.string(), z.array(z.number().int().positive())).nullable(),
      environment: z.strictObject({
        serverEncoding: locale,
        databaseEncoding: locale,
        collate: locale,
        ctype: locale,
        provider: z.enum(['libc', 'icu', 'builtin']),
        icuLocale: locale.nullable(),
        collationVersion: locale.nullable(),
        folderCollation: locale.nullable(),
      }),
    }),
  ])
  .refine(
    (m) =>
      m.id.startsWith('v' + m.version + '-') &&
      (m.version === 1 || (m.fingerprint === 1) === !!m.legacyOrder),
  )
export async function exists(path) {
  try {
    return await lstat(path)
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
  }
}
export async function free(path) {
  const s = await statfs(path)
  return s.bavail * s.bsize
}
export function distinct(a, b) {
  for (const [x, y] of [
    [a, b],
    [b, a],
  ]) {
    const rel = relative(resolve(x), resolve(y))
    requireSafe(isAbsolute(rel) || /^\.\.([\\/]|$)/.test(rel), 'overlap')
  }
}
export async function privateRoot(path, create = false) {
  requireSafe(isAbsolute(path) && resolve(path) !== dirname(resolve(path)), 'unsafe_root')
  path = resolve(path)
  distinct(path, resolve('.'))
  for (let p = path; ; p = dirname(p)) {
    const s = await exists(p)
    requireSafe((!s || s.isDirectory()) && !(await exists(join(p, '.git'))), 'unsafe_root')
    if (dirname(p) === p) break
  }
  if (create) {
    await mkdir(path, { mode: 0o700 })
    if (process.platform === 'win32') {
      const sid = execFileSync('whoami.exe', ['/user', '/fo', 'csv', '/nh'], { windowsHide: true })
        .toString()
        .match(/S-1-[\d-]+/)?.[0]
      requireSafe(sid, 'acl')
      execFileSync('icacls.exe', [path, '/inheritance:r', '/grant:r', '*' + sid + ':(OI)(CI)F'], {
        windowsHide: true,
        stdio: 'ignore',
      })
    }
  }
  const stat = await lstat(path)
  requireSafe(stat.isDirectory() && !relative(path, await realpath(path)), 'unsafe_root')
  if (process.platform === 'win32') {
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `
 $ErrorActionPreference='Stop'
 $acl=[IO.Directory]::GetAccessControl($env:NDV_CHECK_PATH)
 $user=[Security.Principal.WindowsIdentity]::GetCurrent().User
 $sid=$user.Value
 # Elevated Windows processes may create directories owned by Administrators.
 if($env:NDV_NEW_ROOT -eq 'yes' -and $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $sid){
   $acl.SetOwner($user)
   [IO.Directory]::SetAccessControl($env:NDV_CHECK_PATH,$acl)
   $acl=[IO.Directory]::GetAccessControl($env:NDV_CHECK_PATH)
 }
 if(!$acl.AreAccessRulesProtected -or $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $sid){exit 1}
 foreach($rule in $acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])){
 if($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Value -notin @($sid,'S-1-5-18','S-1-5-32-544')){exit 1}
 }`,
      ],
      {
        env: { ...process.env, NDV_CHECK_PATH: path, NDV_NEW_ROOT: create ? 'yes' : 'no' },
        windowsHide: true,
        stdio: 'ignore',
      },
    )
  } else requireSafe(stat.uid === process.getuid() && !(stat.mode & 0o077), 'permissions')
  return path
}
export async function write(path, data) {
  const fd = await open(path, 'wx', 0o600)
  try {
    await fd.writeFile(data)
    await fd.sync()
  } finally {
    await fd.close()
  }
}
export async function exclusive(root, run) {
  const lock = join(root, '.busy')
  // Keep the open file description in Node. On Linux the kernel releases the
  // directory lock even on SIGKILL. Never unlink a legacy operator's lock.
  if (process.platform === 'linux') {
    const dir = await open(root, 'r')
    try {
      try {
        execFileSync('flock', ['-xn', '3'], {
          stdio: ['ignore', 'ignore', 'ignore', dir.fd],
          timeout: 5000,
        })
      } catch (e) {
        throw new Failure(e.status === 1 ? 'vault_busy' : 'vault_lock')
      }
      requireSafe(!(await exists(lock)), 'vault_busy')
      return await run()
    } finally {
      await dir.close()
    }
  }
  try {
    await write(lock, String(process.pid))
  } catch {
    throw new Failure('vault_busy')
  }
  try {
    return await run()
  } finally {
    await unlink(lock)
  }
}
export async function regular(path) {
  const s = await lstat(path)
  requireSafe(s.isFile() && s.nlink === 1, 'unsafe_file')
  return s.size
}
// The selection is durable before the first remote read. It remains in
// continuity.json until the independent pin and the status are committed.
export async function requireIdleTransfers(root) {
  const file = join(root, 'continuity.json')
  if (await exists(file)) {
    requireSafe((await regular(file)) <= 16384, 'oversize')
    const state = JSON.parse(await readFile(file, 'utf8'))
    requireSafe(
      !state.manual && !state.active && !state.pending?.length && state.stage !== 'transfer',
      'pending_transfer',
    )
  }
  requireSafe(
    !(await readdir(root)).some((name) => name.startsWith('.pending-')),
    'pending_transfer',
  )
}

export async function checksum(path) {
  const bytes = await regular(path)
  const h = createHash('sha256')
  for await (const b of createReadStream(path)) h.update(b)
  return { bytes, sha256: h.digest('hex') }
}
export async function manifest(root, key) {
  requireSafe(idPattern.test(key), 'invalid_id')
  const dir = join(root, key)
  requireSafe((await lstat(dir)).isDirectory(), 'unsafe_directory')
  const file = join(dir, 'manifest.json'),
    seal = join(dir, 'COMPLETE')
  requireSafe((await regular(file)) <= 64 * 1024 ** 2 && (await regular(seal)) === 64, 'manifest')
  const raw = await readFile(file)
  requireSafe(digest(raw) === (await readFile(seal, 'utf8')), 'manifest_checksum')
  let m
  try {
    m = format.parse(JSON.parse(raw))
  } catch {
    throw new Failure('manifest')
  }
  requireSafe(m.id === key, 'invalid_id')
  requireSafe(Math.trunc(m.postgres / 10000) === 17, 'postgres_version')
  requireSafe(
    m.schema === hashes.length && JSON.stringify(m.migrations) === JSON.stringify(hashes),
    'schema',
  )
  return m
}
export async function checkDump(dir, m) {
  for (const [name, item] of Object.entries(m.tables)) {
    const file = await checksum(join(dir, name + '.copy'))
    requireSafe(file.sha256 === item.sha256 && file.bytes === item.bytes, 'dump_checksum')
  }
}
export async function verify(root, key, tables) {
  const m = await manifest(root, key)
  const dir = join(root, key)
  requireSafe(
    JSON.stringify(Object.keys(m.tables)) ===
      JSON.stringify(tables(!!m.tables.rehearsal, !!m.tables.catalog_origin)),
    'schema',
  )
  await checkDump(dir, m)
  const store = new LocalStorage(join(dir, 'media'))
  requireSafe((await store.identity()) === m.storage, 'storage')
  try {
    for (const file of m.objects) await store.verify(file)
  } catch {
    throw new Failure('media_checksum')
  }
  return m
}
export const size = (m) =>
  [...Object.values(m.tables), ...m.objects].reduce((n, f) => n + f.bytes, 0)
export async function list(root) {
  const result = []
  for (const key of (await readdir(root)).filter((k) => idPattern.test(k))) {
    try {
      const m = await manifest(root, key)
      const stamp = join(root, key, 'DRILLED')
      let drilled = null
      if (await exists(stamp)) {
        requireSafe((await regular(stamp)) < 128, 'stamp')
        const value = await readFile(stamp, 'utf8')
        const [seal, time] =
          m.version === 1 && !value.includes(' ')
            ? [await readFile(join(root, key, 'COMPLETE'), 'utf8'), value]
            : value.split(' ')
        requireSafe(seal === (await readFile(join(root, key, 'COMPLETE'), 'utf8')), 'stamp')
        drilled = z.iso.datetime().parse(time)
      }
      result.push({
        id: key,
        version: m.version,
        environment: m.environment ?? null,
        serialization: m.serialization ?? 1,
        fingerprint: m.fingerprint ?? 1,
        storage: m.storage,
        created: m.created,
        revision: m.revision,
        objects: m.objects.length,
        bytes: size(m),
        postgres: m.postgres,
        schema: m.schema,
        app: m.app,
        counts: Object.fromEntries(Object.entries(m.tables).map(([k, v]) => [k, v.rows])),
        drilled,
      })
    } catch {
      result.push({ id: key, invalid: true })
    }
  }
  return result.sort((a, b) => (b.created ?? '').localeCompare(a.created ?? ''))
}
export async function markDrill(root, key) {
  const target = join(root, key, 'DRILLED')
  const temp = target + '-' + randomUUID()
  await write(
    temp,
    (await readFile(join(root, key, 'COMPLETE'), 'utf8')) + ' ' + new Date().toISOString(),
  )
  await rename(temp, target)
}
