import type { Manifest } from '../../../app/src/content/schema.ts'
import type { PoolClient } from 'pg'
import { FieldError } from './storage.mts'
import { hashes } from '../../src/db/plan.ts'
import {
  prepare,
  inspectMedia,
  recheckMedia,
  hash,
  ImportError,
  verify,
  publicRoot,
} from './source.mts'
import { plan } from './plan.mts'
import { write } from './write.mts'
import { fingerprint, order, readManifest, receipt, relations, type Query } from './snapshot.mts'

type Options = { apply?: boolean; expect?: string; root?: string }
export async function importCatalog(client: PoolClient, input: Manifest, options: Options = {}) {
  const start = performance.now()
  let queries = 0,
    postgresMs = 0
  const query = (async (sql: string, params?: unknown[]) => {
    const t = performance.now()
    queries++
    try {
      return await client.query(sql, params)
    } finally {
      postgresMs += performance.now() - t
    }
  }) as Query
  const mode = options.apply ? 'apply' : 'dry-run'
  const root = options.root ?? publicRoot
  const validationStart = performance.now()
  let prepared: Manifest
  try {
    prepared = prepare(input)
  } catch (e) {
    if (e instanceof FieldError) return e.report()
    throw e
  }
  const validationMs = performance.now() - validationStart
  const initial = await receipt(query)
  const check = performance.now()
  const source = await inspectMedia(prepared, root)
  let mediaMs = validationMs + performance.now() - check
  const { data, digest } = source
  await query(options.apply ? 'begin' : 'begin isolation level repeatable read read only')
  try {
    await query(
      "set local search_path=public,pg_temp;set local lock_timeout='30s';set local timezone='UTC'",
    )
    if (options.apply) {
      await query('select pg_advisory_xact_lock(25001)')
      await query('select pg_advisory_xact_lock(25002)')
      if ((await query("select to_regclass('public.catalog_origin') as origin")).rows[0].origin)
        throw new ImportError('Git cutover already recorded. Reconcile before publishing.')
      await query(
        'lock table ' +
          Object.keys(relations).join(',') +
          ',catalog_imports in share row exclusive mode',
      )
    }
    const journal = await query<{ version: number; hash: string }>(
      'select version,hash from ndv_migrations order by version',
    )
    if (
      journal.rows.length !== hashes.length ||
      journal.rows.some((r, i) => r.version !== i + 1 || r.hash !== hashes[i])
    )
      throw new ImportError('Incompatible migration history')
    const active = await receipt(query)
    const { state, empty } = await fingerprint(query, active?.state_hash)
    const token = hash([state, digest, active?.revision])
    const intact = active?.state_hash === state
    const prior = active && intact ? await readManifest(query, active) : undefined
    const p = await plan(query, source, prior)
    const { conflicts, summary } = p
    if (active ? !intact : !empty)
      conflicts.add('Unmanaged dataset or local edits. Use a separate import database')
    if (initial?.revision !== active?.revision && active?.digest !== digest)
      conflicts.add('Concurrent snapshot change. Review again')
    if (options.expect !== undefined && options.expect !== token)
      conflicts.add('Stale plan or source')
    if (active && !summary.changes && digest !== active.digest)
      conflicts.add('Source bytes or receipt changed')
    let revision = active?.revision ?? null
    const canApply = !conflicts.size
    const changed = canApply && summary.changes > 0
    if (canApply && !changed && prior) verify(data, prior)
    const layout = order(data)
    if (options.apply && changed) {
      await write(query, p, data)
      verify(data, await readManifest(query, layout))
    }
    if (options.apply && canApply) {
      const recheck = performance.now()
      recheckMedia(source.media, root)
      mediaMs += performance.now() - recheck
    }
    if (options.apply && changed) {
      await query('update catalog_revisions set active=false where active')
      revision = (
        await query<{ id: string }>(
          'insert into catalog_revisions(latest_count,active) values($1,true) returning id',
          [data.home.latestCount],
        )
      ).rows[0].id
      const next = await fingerprint(query)
      await query(
        `insert into catalog_imports(revision_id,source_version,digest,state_hash,work_order,release_order,result,changes,media_status)
 values($1,$2,$3,$4,$5,$6,'applied',$7,'source_verified')`,
        [
          revision,
          data.version,
          digest,
          next.state,
          layout.work_order,
          layout.release_order,
          summary.changes,
        ],
      )
    }
    await query(options.apply && changed ? 'commit' : 'rollback')
    return {
      mode,
      sourceVersion: data.version,
      digest,
      token,
      revision,
      validation: 'passed',
      media: canApply ? 'source_verified' : 'unchecked',
      canApply,
      result: !canApply
        ? 'blocked'
        : !changed
          ? 'unchanged'
          : options.apply
            ? 'applied'
            : 'planned',
      ...summary,
      conflicts: [...conflicts],
      metrics: { queries, mediaMs, postgresMs, totalMs: performance.now() - start },
    }
  } catch (e) {
    await query('rollback')
    const code = (e as { code?: string }).code
    if (code === '23505' || code === '23514' || code === '23503')
      throw new ImportError(
        'Catalog conflict ' +
          code +
          '. Check reserved identities, metadata and references. Transaction rolled back.',
      )
    throw e
  }
}
