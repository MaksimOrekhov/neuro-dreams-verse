import { statfs } from 'node:fs/promises'
import { hash, streamSource } from '../catalog/source.mts'
import { assertIdentity } from '../../src/media/storage.ts'
import { begin, inspectDatabase, publish, status } from './database.mjs'
import { requireMatch } from './source.mjs'

const now = () => performance.now()
const free = async (path) => {
  const s = await statfs(path)
  return s.bsize * s.bavail
}
const sum = (files) => files.reduce((n, f) => n + f.bytes, 0)
const seal = (plan) => hash(['ndv-043:1', plan])
const proof = (plan) => hash(['ndv-043:verified:1', plan])

async function inventory(store, source) {
  const missing = []
  for (const file of source.objects.values()) {
    if (await store.stat(file.sha256)) await store.verify(file)
    else missing.push(file)
  }
  let staged = 0
  for await (const item of store.inventory()) {
    if (item.kind === 'stage') staged++
    else requireMatch(source.objects.has(item.key), 'unrelated_object')
  }
  return { missing, staged }
}

async function copy(store, s, id, missing) {
  const start = now()
  let created = 0
  for (const file of missing) {
    await assertIdentity(store, id)
    const input = streamSource(s.root, file)
    let pending
    try {
      pending = await store.stage(file, input)
      await assertIdentity(store, id)
      if (await pending.commit()) created++
    } finally {
      input.destroy()
      await pending?.abort()
    }
  }
  return { created, copyMs: now() - start }
}

async function read(client, ctx, s, id) {
  const q = client.query.bind(client)
  try {
    await begin(q)
    if (!s) {
      const { db, binding, publication, active, origin } = await status(q)
      requireMatch(!binding || binding.storage_id === id, 'storage_mismatch')
      return {
        db,
        storage: id,
        binding,
        publication,
        revision: active?.revision ?? null,
        source: origin?.archive.revision ?? null,
      }
    }
    return await inspectDatabase(client, s, ctx.media, id)
  } finally {
    await q('rollback')
  }
}

export async function migrate(ctx, action, options = {}) {
  const { client, store, media, load } = ctx
  const q = client.query.bind(client)
  const start = now()
  const apply = action === 'apply',
    reviewing = action === 'verify' && !!options.report
  const { report, expect } = options
  requireMatch(['plan', 'verify', 'apply', 'status', 'reconcile'].includes(action), 'arguments')
  if (apply || reviewing) {
    requireMatch(
      report?.result === (apply ? 'verified' : 'planned') &&
        report.plan &&
        expect &&
        report.token === expect &&
        seal(report.plan) === expect &&
        (!apply || report.verification === proof(report.plan)),
      'review_required',
    )
  } else requireMatch(!report && !expect, 'arguments')
  if (apply)
    requireMatch(
      (await q('select pg_try_advisory_lock(25040) as acquired')).rows[0].acquired,
      'migration_busy',
    )
  let writing = false
  try {
    if (apply) await q('select pg_advisory_lock_shared(25003)')
    const id = await store.identity()
    if (action === 'status') return { result: 'status', ...(await read(client, ctx, null, id)) }
    const s = await load()
    const { target, changes } = await read(client, ctx, s, id)
    const { missing, staged } = await inventory(store, s)
    await assertIdentity(store, id)
    const ready = !!target.revision
    requireMatch(!ready || !missing.length, 'published_media_missing')
    const dbBudget = ready
      ? 0
      : 64 * 1024 ** 2 + 8 * Buffer.byteLength(JSON.stringify([s.data, s.archive]))
    const disk = { mediaBytes: sum(missing), databaseEstimate: dbBudget }
    const planned = {
      source: s.summary,
      target,
      postgres: changes.summary,
      copy: missing.map((f) => f.sha256),
      disk,
    }
    const warnings = staged ? ['uncommitted_stage_files:' + staged] : []
    const available = ctx.free ?? free
    const capacity = {
      media: await available(media),
      db: ctx.dbVolume ? await available(ctx.dbVolume) : null,
    }
    if (capacity.db === null) warnings.push('confirm_database_space_separately')
    const conflicts = []
    if (
      capacity.media < disk.mediaBytes + dbBudget ||
      (capacity.db !== null && capacity.db < dbBudget)
    )
      conflicts.push('insufficient_space')
    const token = seal(planned)
    const summary = { token, plan: planned, warnings, conflicts, capacity }
    if (action === 'plan') return { ...summary, result: conflicts.length ? 'blocked' : 'planned' }
    requireMatch(!conflicts.length, 'insufficient_space')
    if (reviewing) {
      requireMatch(token === expect, 'stale_plan')
      return { ...summary, result: 'verified', verification: proof(planned) }
    }
    if (!apply) {
      requireMatch(ready, 'unpublished')
      return {
        ...summary,
        result: 'reconciled',
        revision: target.revision,
        projection: target.projection,
      }
    }
    const previous = report.plan
    requireMatch(
      hash(previous.source) === hash(s.summary) &&
        previous.target.storage === id &&
        hash(previous.target.db) === hash({ ...target.db, migrated: previous.target.db.migrated }),
      'stale_plan',
    )
    if (ready) {
      requireMatch(target.receipt === expect || token === expect, 'stale_plan')
      return {
        result: 'unchanged',
        token: expect,
        revision: target.revision,
        projection: target.projection,
        created: 0,
        lockMs: 0,
        copyMs: 0,
        totalMs: now() - start,
      }
    }
    // A previous attempt can only have filled a subset of the approved holes.
    const permitted = new Set(previous.copy)
    requireMatch(
      hash(previous.target) === hash(target) &&
        hash(previous.postgres) === hash(planned.postgres) &&
        missing.every((f) => permitted.has(f.sha256)),
      'stale_plan',
    )
    const copied = await copy(store, s, id, missing)
    const locked = now()
    writing = true
    await begin(q, true)
    const current = await inspectDatabase(client, s, media, id)
    requireMatch(hash(current.target) === hash(target), 'destination_changed')
    const projection = await publish(q, s, id, current.changes, expect)
    const revision = (await status(q)).active.revision
    s.check()
    requireMatch(!(await inventory(store, s)).missing.length, 'incomplete_media')
    await assertIdentity(store, id)
    await q('commit')
    writing = false
    return {
      result: 'applied',
      revision,
      projection,
      token: expect,
      ...copied,
      lockMs: now() - locked,
      totalMs: now() - start,
    }
  } finally {
    if (writing) await q('rollback')
    if (apply) await q('select pg_advisory_unlock_shared(25003);select pg_advisory_unlock(25040)')
  }
}
