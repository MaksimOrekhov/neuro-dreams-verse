import { join } from 'node:path'
import { readFile, appendFile, rename, readdir, rmdir, unlink } from 'node:fs/promises'
import { LocalStorage } from '../../src/media/local.ts'
import { assertReady } from '../../src/bootstrap.ts'
import { adminPool, tables } from './snapshot.mjs'
import {
  digest,
  idPattern,
  requireSafe,
  requireIdleTransfers,
  verify,
  list,
  exists,
  free,
  regular,
} from './vault.mjs'

// Never recursively remove a tree supplied by the operator.
async function inventory(dir, m, drilled) {
  const files = new Set([
    'manifest.json',
    'COMPLETE',
    'media/.ndv-media',
    ...Object.keys(m.tables).map((t) => t + '.copy'),
  ])
  if (drilled) files.add('DRILLED')
  const dirs = new Set(['media', 'media/staging', 'media/objects'])
  for (const { sha256: k } of m.objects) {
    const a = 'media/objects/' + k.slice(0, 2)
    const b = a + '/' + k.slice(2, 4)
    dirs.add(a)
    dirs.add(b)
    files.add(b + '/' + k + '.webp')
  }
  const paths = [],
    folders = []
  async function visit(prefix) {
    for (const entry of await readdir(join(dir, prefix), { withFileTypes: true })) {
      const path = prefix + entry.name
      if (entry.isDirectory() && dirs.has(path)) {
        await visit(path + '/')
        folders.push(path)
      } else {
        requireSafe(entry.isFile() && files.has(path), 'unexpected_file')
        paths.push(path)
      }
    }
  }
  await visit('')
  return { paths, folders }
}

export async function prune(root, keep, confirmation, scheduled = false) {
  const pinned = new Set()
  if (!scheduled) await requireIdleTransfers(root)
  else {
    // Called only under the vault lock after committing the local queue.
    const path = join(root, 'continuity.json')
    requireSafe((await regular(path)) <= 16384, 'oversize')
    const state = JSON.parse(await readFile(path, 'utf8'))
    requireSafe(Array.isArray(state.pending) && state.pending.length <= 2, 'invalid_queue')
    for (const id of [state.id, state.receipt?.id, state.active, state.manual, ...state.pending]) {
      if (id === undefined) continue
      requireSafe(idPattern.test(id), 'invalid_queue')
      pinned.add(id)
    }
    for (const name of await readdir(root)) {
      if (!name.startsWith('.pending-')) continue
      const id = name.slice('.pending-'.length)
      requireSafe(idPattern.test(id), 'pending_transfer')
      pinned.add(id)
    }
  }
  requireSafe(Number.isSafeInteger(keep) && keep >= 1, 'retention')
  const copies = (await list(root)).filter((c) => !c.invalid)
  requireSafe(new Set(copies.map((c) => c.storage)).size <= 1, 'mixed_storage')
  const valid = []
  for (const c of copies) {
    try {
      await verify(root, c.id, tables)
      valid.push(c)
    } catch {
      /* quarantine corrupt copies for manual investigation */
    }
  }
  const protectedCopy = valid.find((c) => c.drilled)
  const lastDrill = valid
    .filter((c) => c.drilled)
    .sort((a, b) => b.drilled.localeCompare(a.drilled))[0]
  const candidates = valid
    .slice(keep)
    .filter((c) => c !== protectedCopy && c !== lastDrill && !pinned.has(c.id))
  const ids = candidates.map((c) => c.id)
  const token = digest(JSON.stringify([keep, valid.map((c) => [c.id, c.drilled]), ids]))
  let removed = 0
  if (confirmation !== undefined) {
    requireSafe(protectedCopy && token === confirmation, 'confirmation')
    for (const key of ids) {
      await verify(root, protectedCopy.id, tables)
      const m = await verify(root, key, tables)
      const { paths, folders } = await inventory(
        join(root, key),
        m,
        valid.find((c) => c.id === key).drilled,
      )
      const retired = join(root, '.retired-' + key)
      requireSafe(!(await exists(retired)), 'retention')
      await rename(join(root, key), retired)
      for (const path of paths) await unlink(join(retired, path))
      for (const path of folders) await rmdir(join(retired, path))
      await rmdir(retired)
      removed++
    }
  }
  return {
    candidates: ids,
    bytes: candidates.reduce((n, c) => n + c.bytes, 0),
    confirmedCopy: protectedCopy?.id ?? null,
    token,
    removed,
  }
}

export async function diagnostics(config, root) {
  const copies = (await list(root)).filter((c) => !c.invalid)
  const result = {
    postgres: false,
    migrations: false,
    media: false,
    orphans: null,
    backupFree: await free(root),
    lastBackup: null,
    lastDrill: null,
  }
  const pool = adminPool(config)
  try {
    const server = await pool.query(
      "select count(*)::int as connections,current_setting('max_connections')::int as capacity,count(*) filter(where datname=current_database() and usename=current_database()||'_runtime')::int as runtime from pg_stat_activity where backend_type='client backend'",
    )
    result.postgres = true
    result.connections = server.rows[0]
    result.probePool = {
      total: pool.totalCount,
      idle: pool.idleCount,
      waiting: pool.waitingCount,
      max: pool.options.max,
    }
    // Verify the journal even if the media volume is offline.
    await assertReady(pool, root)
    result.migrations = true
    const store = new LocalStorage(config.media)
    const storage = await store.identity()
    const lineage = copies.filter((c) => c.storage === storage)
    result.lastBackup = lineage[0]?.created ?? null
    result.lastDrill =
      lineage
        .map((c) => c.drilled)
        .filter(Boolean)
        .sort()
        .at(-1) ?? null
    result.mediaFree = await free(config.media)
    requireSafe(
      (
        await pool.query(
          'select 1 from media_binding join catalog_publication using(storage_id,revision_id) where storage_id=$1',
          [storage],
        )
      ).rowCount === 1,
      'binding',
    )
    const sandbox = (await pool.query("select to_regclass('public.rehearsal') as name")).rows[0]
      .name
    const known = new Set(
      (
        await pool.query(
          'select sha256 from media_files' +
            (sandbox
              ? ' union select unnest(staged) from rehearsal where result is null and not cancelled and expires>now()'
              : ''),
        )
      ).rows.map((f) => f.sha256),
    )
    let orphans = 0
    for await (const f of store.inventory())
      if (f.kind === 'object') {
        if (!known.delete(f.key)) orphans++
      }
    result.missing = known.size
    result.orphans = orphans
    result.media = !known.size
  } catch {
    /* retain independent indicators, never serialize a driver exception */
  } finally {
    await pool.end()
  }
  result.diskPressure = Math.min(result.mediaFree ?? 0, result.backupFree) < 512 * 1024 ** 2
  return result
}
export async function log(root, event) {
  const file = join(root, 'operations.jsonl')
  const line = JSON.stringify(event) + '\n'
  if ((await exists(file)) && (await regular(file)) + Buffer.byteLength(line) > 1024 * 1024) {
    if (await exists(file + '.1')) await unlink(file + '.1')
    await rename(file, file + '.1')
  }
  await appendFile(file, line, { mode: 0o600 })
}
