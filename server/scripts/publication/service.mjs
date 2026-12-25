import { randomBytes, createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import { readFile } from 'node:fs/promises'
import { drizzle } from 'drizzle-orm/node-postgres'
import { sql } from 'drizzle-orm'
import {
  ConflictException,
  ServiceUnavailableException,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common'
import { publishingModule, PreparationConflict } from '../../src/publishing/publishing.module.ts'
import { assertIdentity } from '../../src/media/storage.ts'
import { validateWebp } from '../../../app/scripts/release.mjs'
import { describe } from '../../../app/scripts/studio.mjs'
import { candidate, files, reviewId, requireState, valid, summary } from './candidate.mjs'
import { build, lockCatalog, publish } from './catalog.mjs'
import { fingerprint } from '../catalog/snapshot.mts'
import { sweep } from './sweep.mjs'

const complete = (r) => r.candidate.assets.every((a) => r.staged.includes(a.sha256))
export function state(row) {
  if (row.withdrawal) return 'Withdrawn'
  if (row.result) return 'Published'
  if (row.cancelled) return 'Cancelled'
  if (row.expired) return 'Expired'
  if (row.revision !== row.candidate.base || row.digest !== row.candidate.sourceDigest)
    return 'Stale'
  if (row.approval) return 'Approved'
  if (row.inspected) return 'Ready'
  if (complete(row)) return 'Staged'
  return row.staged.length ? 'Uploading' : 'Prepared'
}
function status(r) {
  return {
    id: r.id,
    state: state(r),
    summary: r.summary,
    staged: r.staged,
    result: r.result,
    withdrawal: r.withdrawal,
  }
}
async function load(q, id, lock = false) {
  const row = (
    await q(
      `select t.*,t.expires<=clock_timestamp() expired,p.revision_id as revision,i.digest
 from rehearsal t cross join catalog_publication p join catalog_imports i on i.revision_id=p.revision_id
 where t.id=$1 and t.storage_id=p.storage_id` + (lock ? ' for update of t' : ''),
      [id],
    )
  ).rows[0]
  if (!row) throw new NotFoundException()
  requireState(reviewId(row.candidate) === row.review)
  return row
}
async function transaction(q, run, read = false) {
  await q(read ? 'begin isolation level repeatable read read only' : 'begin')
  try {
    await q("set local timezone='UTC'; set local search_path=public,pg_temp")
    const value = await run()
    await q('commit')
    return value
  } catch (error) {
    await q('rollback')
    throw error
  }
}
async function upload(store, storage, file, req, metrics) {
  valid(
    file &&
      (!req.headers['content-length'] || Number(req.headers['content-length']) === file.bytes),
  )
  const data = Buffer.alloc(file.bytes)
  let n = 0
  for await (const chunk of req) {
    if (n + chunk.length > file.bytes) throw new PayloadTooLargeException()
    chunk.copy(data, n)
    n += chunk.length
  }
  valid(n === file.bytes && createHash('sha256').update(data).digest('hex') === file.sha256)
  const start = performance.now()
  valid(
    data.length >= 30 &&
      data.toString('latin1', 0, 4) === 'RIFF' &&
      data.readUInt32LE(4) + 8 === n &&
      data.toString('latin1', 8, 16) === 'WEBPVP8 ',
  )
  try {
    await validateWebp(data, file)
  } catch {
    valid(false)
  }
  metrics.decode += performance.now() - start
  const dedup = performance.now()
  await assertIdentity(store, storage)
  if (await store.stat(file.sha256)) await store.verify(file)
  else {
    const pending = await store.stage(file, Readable.from([data]))
    try {
      await assertIdentity(store, storage)
      await pending.commit()
    } catch (e) {
      await pending.abort()
      throw e
    }
    metrics.temp = Math.max(metrics.temp, n)
    metrics.bytes += n
  }
  metrics.dedup += performance.now() - dedup
}
export async function sandbox({ pool, store, runtime }, enabled, resume = false) {
  const dbName = runtime.database.database
  if (
    enabled !== 'synthetic-only' ||
    !/^fixture_[0-9a-f]{20}$/.test(dbName) ||
    runtime.bind !== '127.0.0.1' ||
    process.env.NODE_ENV === 'production'
  )
    throw Error('Sandbox only')
  const storage = await store.identity()
  async function binding(client) {
    const check = await drizzle(client)
      .execute(sql`select 1 from media_binding b join catalog_publication using(storage_id,revision_id)
where current_database()=${dbName} and storage_id=${storage}::uuid`)
    if (check.rowCount !== 1) throw new ServiceUnavailableException()
    await assertIdentity(store, storage)
  }
  await binding(pool)
  if (resume)
    requireState(
      !(await pool.query('select 1 from rehearsal where storage_id<>$1 limit 1', [storage]))
        .rowCount,
    )
  else await pool.query(await readFile(new URL('./sandbox.sql', import.meta.url), 'utf8'))
  const key = randomBytes(32).toString('hex')
  const metrics = { queries: 0, decode: 0, dedup: 0, locked: 0, temp: 0, bytes: 0, metadata: 0 }
  async function session(run, exclusive = false) {
    const client = await pool.connect()
    const q = (...args) => {
      metrics.queries++
      return client.query(...args)
    }
    const suffix = exclusive ? '' : '_shared'
    let broken = true
    try {
      await q('select pg_advisory_lock' + suffix + '(25003)')
      await binding(client)
      metrics.queries++
      return await run(q, client)
    } finally {
      try {
        await q('select pg_advisory_unlock' + suffix + '(25003)')
        broken = false
      } finally {
        client.release(broken)
      }
    }
  }
  async function execute(action, id, input, sha) {
    return session(async (q, client) => {
      if (action === 'prepare') {
        const start = performance.now()
        const c = candidate(input)
        metrics.metadata += performance.now() - start
        const review = reviewId(c)
        return transaction(q, async () => {
          await q('select pg_advisory_xact_lock(hashtextextended($1,35))', [c.operationId])
          const prior = await q('select review from rehearsal where id=$1', [c.operationId])
          if (prior.rowCount) requireState(prior.rows[0].review === review, 'OPERATION_REUSED')
          else {
            await q('select pg_advisory_xact_lock_shared(25002)')
            const report = await build(q, c)
            await q(
              'insert into rehearsal(id,storage_id,candidate,review,summary) values($1,$2,$3,$4,$5)',
              [c.operationId, storage, c, review, report.summary],
            )
          }
          return status(await load(q, c.operationId))
        }).catch(async (error) => {
          if (!(error instanceof ConflictException)) throw error
          const known = new Set(
            (await q('select sha256 from media_files')).rows.map((r) => r.sha256),
          )
          throw new PreparationConflict({ ...summary(c, known), conflicts: [error.message] })
        })
      }
      const r = await load(q, id)
      if (action === 'status') return status(r)
      if (action === 'stage') {
        requireState(['Prepared', 'Uploading', 'Staged', 'Ready', 'Approved'].includes(state(r)))
        const file = files(r.candidate).find((f) => f.sha256 === sha)
        await upload(store, storage, file, input, metrics)
        return transaction(q, async () => {
          const current = await load(q, id, true)
          requireState(
            ['Prepared', 'Uploading', 'Staged', 'Ready', 'Approved'].includes(state(current)),
          )
          if (!current.staged.includes(sha))
            await q('update rehearsal set staged=array_append(staged,$2) where id=$1', [id, sha])
          return status(await load(q, id))
        })
      }
      if (action === 'cancel') {
        valid(!input || !Object.keys(input).length)
        return transaction(q, async () => {
          const current = await load(q, id, true)
          requireState(!current.result)
          await q('update rehearsal set cancelled=true where id=$1', [id])
          return status(await load(q, id))
        })
      }
      if (action === 'inspect') {
        requireState(['Staged', 'Ready', 'Approved'].includes(state(r)))
        for (const file of files(r.candidate)) await store.verify(file)
        return transaction(q, async () => {
          const current = await load(q, id, true)
          requireState(['Staged', 'Ready', 'Approved'].includes(state(current)))
          await q('update rehearsal set inspected=review where id=$1', [id])
          return {
            reviewId: r.review,
            entry: r.candidate.entry,
            assets: r.candidate.assets,
            frames: r.candidate.entry.works.map(describe),
            summary: r.summary,
          }
        })
      }
      valid(input && Object.keys(input).length === 1 && typeof input.confirm === 'string')
      const withdraw = action === 'rollback'
      requireState(input.confirm === (withdraw ? 'WITHDRAW-TEST-' : 'APPROVE-TEST-') + r.review)
      if (action === 'approve')
        return transaction(q, async () => {
          const current = await load(q, id, true)
          requireState(
            ['Ready', 'Approved'].includes(state(current)) && current.inspected === r.review,
          )
          await q('update rehearsal set approval=review where id=$1', [id])
          return status(await load(q, id))
        })
      const column = withdraw ? 'withdrawal' : 'result'
      if (r[column]) return r[column]
      requireState(state(r) === (withdraw ? 'Published' : 'Approved'))
      const prepared = await transaction(
        q,
        async () => {
          const latest = await load(q, id)
          if (latest[column]) return { replay: latest[column] }
          const plan = await build(q, r.candidate, withdraw)
          // NDV-030 triggers revoke this generation on every catalog write.
          // Compare it again under the writer lock instead of hashing twice there.
          requireState(
            (await fingerprint(q, plan.active.state_hash)).state === plan.active.state_hash,
          )
          return plan
        },
        true,
      )
      if (prepared.replay) return prepared.replay
      for (const file of prepared.objects) await store.verify(file)
      let locked
      const result = await transaction(q, async () => {
        await lockCatalog(q)
        locked = performance.now()
        const row = await load(q, id, true)
        if (row[column]) return row[column]
        requireState(
          row.review === r.review &&
            row.approval === r.review &&
            row.inspected === r.review &&
            state(row) === (withdraw ? 'Published' : 'Approved'),
        )
        await binding(client)
        metrics.queries++
        const revision = await publish(q, prepared, storage)
        await assertIdentity(store, storage)
        const receipt = {
          id,
          revision,
          slug: r.candidate.entry.release.slug,
          state: withdraw ? 'Withdrawn' : 'Published',
        }
        await q('update rehearsal set ' + column + '=$2 where id=$1', [id, receipt])
        return receipt
      })
      metrics[withdraw ? 'withdrawLock' : 'locked'] = performance.now() - locked
      return result
    })
  }
  return {
    key,
    modules: [publishingModule({ key, execute })],
    metrics,
    sweep: (opts) => session((q) => sweep(q, store, storage, opts), true),
  }
}
