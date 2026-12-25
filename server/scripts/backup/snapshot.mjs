import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import copy from 'pg-copy-streams'
import { LocalStorage } from '../../src/media/local.ts'
import { assertReady, database } from '../../src/bootstrap.ts'
import { hashes } from '../../src/db/plan.ts'
import { fingerprint, receipt, relations } from '../catalog/snapshot.mts'
import { project } from '../../src/catalog/service.ts'
import { mediaUrl } from '../../src/media/url.ts'
import { checkDump, digest, distinct, format, free, id, requireSafe, write } from './vault.mjs'

const app = JSON.parse(await readFile(new URL('../../package.json', import.meta.url))).version
// Dependency order. The release cover FK is deferred. Sessions are deliberately never copied.
export function tables(sandbox) {
  return [
    'ndv_bootstrap',
    'ndv_migrations',
    'themes',
    'work_allocator',
    'catalog_identities',
    'works',
    'releases',
    'release_members',
    'work_tags',
    'work_palette',
    'release_swatches',
    'home_collections',
    'home_featured',
    'media_files',
    'asset_versions',
    'catalog_revisions',
    'catalog_imports',
    'published_media',
    'media_binding',
    'catalog_publication',
    'users',
    'login_identities',
    'libraries',
    'library_versions',
    'saved_works',
    'release_bookmarks',
    'library_folders',
    'folder_members',
    'library_receipts',
    ...(sandbox ? ['rehearsal'] : []),
  ]
}
const order = {
  ...relations,
  ndv_bootstrap: 'singleton',
  ndv_migrations: 'version',
  catalog_imports: 'revision_id',
  published_media: 'work_id,role,version',
  media_binding: 'singleton',
  catalog_publication: 'singleton',
  users: 'id',
  login_identities: 'provider,subject',
  libraries: 'owner',
  library_versions: 'owner,entity',
  saved_works: 'owner,work_id',
  release_bookmarks: 'owner,release_id',
  library_folders: 'owner,folder_id',
  folder_members: 'owner,folder_id,work_id',
  library_receipts: 'owner,undo_of nulls first,revision,operation_id',
  rehearsal: 'id',
}
export const local =
  "set local timezone='UTC';set local search_path=public,pg_temp;set local datestyle='ISO, YMD';set local bytea_output='hex';set local statement_timeout='5min';set local lock_timeout='10s'"
export const adminPool = (config) =>
  database({ ...config, database: { ...config.database, query_timeout: 0, max: 2 } })
export async function plan(client) {
  const { rows } = await client.query(
    `select t.tablename as name,string_agg(quote_ident(a.attname),',' order by a.attnum) as cols from pg_tables t join pg_attribute a on a.attrelid=to_regclass('public.'||quote_ident(t.tablename)) where schemaname='public' and attnum>0 and not attisdropped and attgenerated='' group by t.tablename`,
  )
  const cols = Object.fromEntries(rows.map((r) => [r.name, r.cols]))
  const names = tables(!!cols.rehearsal)
  requireSafe(
    Object.hasOwn(cols, 'sessions') &&
      names.length + 1 === rows.length &&
      names.every((n) => Object.hasOwn(cols, n)),
    'schema',
  )
  return names.map((name) => ({ name, cols: cols[name] }))
}
export async function dump(client, table, path) {
  const { name, cols } = table
  const stream = client.query(
    copy.to(
      'COPY (SELECT ' + cols + ' FROM public.' + name + ' ORDER BY ' + order[name] + ') TO STDOUT',
    ),
  )
  const hash = createHash('sha256')
  let bytes = 0,
    rows = 0
  async function* count(input) {
    for await (const b of input) {
      bytes += b.length
      hash.update(b)
      for (let i = b.indexOf(10); i !== -1; i = b.indexOf(10, i + 1)) rows++
      if (path) yield b
    }
  }
  if (path)
    await pipeline(
      stream,
      count,
      createWriteStream(path, { mode: 0o600, flags: 'wx', flush: true }),
    )
  else
    await pipeline(stream, async (input) => {
      for await (const chunk of count(input)) void chunk
    })
  return { bytes, rows, sha256: hash.digest('hex') }
}
export async function restoreTable(client, table, dir) {
  await pipeline(
    createReadStream(join(dir, table.name + '.copy')),
    client.query(copy.from('COPY public.' + table.name + ' (' + table.cols + ') FROM STDIN')),
  )
}
export async function inspect(client, storage, sandbox, created) {
  const q = client.query.bind(client)
  const active = await receipt(q)
  requireSafe(active && active.state_hash === (await fingerprint(q)).state, 'catalog')
  const row = (
    await q(
      'select manifest,storage_id,revision_id as revision from catalog_publication join media_binding using(storage_id,revision_id)',
    )
  ).rows[0]
  requireSafe(row?.storage_id === storage && row.revision === active.revision, 'binding')
  const { full } = project(row)
  const refs = (
    await q(
      'select work_id,role,version,sha256,width,height,bytes,revision_id from published_media join asset_versions using(work_id,role,version) join media_files using(object_key)',
    )
  ).rows
  const index = new Map(
    refs.map((f) => [mediaUrl(Number(f.work_id), f.role, f.version, f.sha256), f]),
  )
  for (const w of full.catalog.works)
    for (const v of Object.values(w.variants)) {
      const f = index.get(v.url)
      requireSafe(
        f &&
          v.bytes === Number(f.bytes) &&
          v.width === f.width &&
          v.height === f.height &&
          f.revision_id === active.revision,
        'reference',
      )
      index.delete(v.url)
    }
  requireSafe(!index.size, 'reference')
  const objects = new Map()
  const staged = sandbox
    ? `union all select a->>'sha256',(a->>'bytes')::bigint from rehearsal r cross join lateral jsonb_array_elements(candidate->'assets') a where not cancelled and result is null and expires>$1 and a->>'sha256'=any(staged)`
    : ''
  const files = await q(
    'select sha256,bytes from media_files ' + staged + ' order by 1',
    sandbox ? [created] : [],
  )
  for (const { sha256, bytes } of files.rows) {
    requireSafe(
      !objects.has(sha256) || objects.get(sha256).bytes === Number(bytes),
      'conflicting_size',
    )
    objects.set(sha256, { bytes: Number(bytes), sha256 })
  }
  return { objects: [...objects.values()], revision: active.revision }
}
export async function copyObjects(source, target, files) {
  for (const f of files) {
    const input = await source.read(f)
    try {
      await (await target.stage(f, input)).commit()
    } finally {
      input.destroy()
    }
  }
}
export async function capture(config, root, hooks = {}) {
  distinct(config.media, root)
  const key = id()
  const dir = join(root, '.partial-' + key)
  await mkdir(dir, { mode: 0o700 })
  const pool = adminPool(config)
  let c
  try {
    c = await pool.connect()
    const store = new LocalStorage(config.media)
    const q = c.query.bind(c)
    const storage = await store.identity()
    // Acquire before taking the snapshot. Otherwise a waiting reader could see rows
    // whose objects the previous exclusive sweep has just deleted.
    await q(
      "set lock_timeout='10s';select pg_advisory_lock_shared(25003);select pg_advisory_lock_shared(25001)",
    )
    const start = performance.now()
    await q('begin isolation level repeatable read read only')
    await q(local)
    const {
      rows: [info],
    } = await q(
      "select current_setting('server_version_num')::int as postgres, now() as created, pg_database_size(current_database()) as bytes",
    )
    requireSafe(Math.trunc(info.postgres / 10000) === 17, 'postgres_version')
    await assertReady(c, config.media)
    const layout = await plan(c)
    const created = info.created.toISOString()
    const refs = await inspect(
      c,
      storage,
      layout.some((t) => t.name === 'rehearsal'),
      created,
    )
    requireSafe(
      (await free(root)) > Number(info.bytes) + refs.objects.reduce((n, f) => n + f.bytes, 0),
      'space',
    )
    await hooks.snapshot?.(c)
    const data = {}
    for (const t of layout) data[t.name] = await dump(c, t, join(dir, t.name + '.copy'))
    const sequence = (await q('select last_value from catalog_revisions_id_seq')).rows[0].last_value
    await q('commit')
    await q('select pg_advisory_unlock_shared(25001)')
    const m = format.parse({
      version: 1,
      id: key,
      created,
      postgres: info.postgres,
      app,
      schema: hashes.length,
      migrations: hashes,
      storage,
      ...refs,
      tables: data,
      sequence,
      databaseBytes: Number(info.bytes),
    })
    const media = join(dir, 'media')
    await mkdir(media, { mode: 0o700 })
    await write(join(media, '.ndv-media'), 'ndv:1:' + storage + '\n')
    const copied = performance.now()
    await copyObjects(store, new LocalStorage(media), m.objects)
    const copyMs = performance.now() - copied
    requireSafe((await store.identity()) === storage, 'binding')
    requireSafe((await q('select pg_advisory_unlock_shared(25003) as ok')).rows[0].ok, 'lease')
    const lockMs = performance.now() - start
    await checkDump(dir, m)
    const body = JSON.stringify(m)
    requireSafe(Buffer.byteLength(body) <= 64 * 1024 ** 2, 'manifest')
    await write(join(dir, 'manifest.json'), body)
    await write(join(dir, 'COMPLETE'), digest(body))
    await rename(dir, join(root, key))
    return { m, lockMs, copyMs }
  } finally {
    c?.release(true)
    await pool.end()
  }
}
