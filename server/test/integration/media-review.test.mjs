import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, cp, readdir, readFile, writeFile, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { live } from '../../../app/src/content/live.ts'
import { importCatalog } from '../../scripts/catalog/import.mts'
import { fixture } from '../media-fixture.mjs'
import { LocalStorage } from '../../src/media/local.ts'
import { cleanup, initialize, syncMedia } from '../../scripts/catalog/media.mts'
import { mediaUrl } from '../../src/media/url.ts'

const run = (name, fn) => test(name, () => fixture(fn))
const apply = { apply: true }
async function outcome(fn) {
  try {
    return await fn()
  } catch (error) {
    return { error: error.message }
  }
}
async function evidence({ query, start, sync }, result) {
  const rows = await query('select * from published_media')
  const { sha256 } = (
    await query(
      "select sha256 from asset_versions join media_files using(object_key) where work_id=0 and role='thumb'",
    )
  ).rows[0]
  const url = mediaUrl(0, 'thumb', 1, sha256)
  const head = await fetch((await start()) + url, { method: 'HEAD' })
  const verify = await outcome(() => sync({ verify: true }))
  console.log({
    ready: result.ready,
    error: result.error,
    published: rows.rowCount,
    head: head.status,
    verify: verify.error ?? verify.ready,
  })
  assert.equal(rows.rowCount, 0)
  assert.notEqual(head.status, 200)
  assert.ok(result.error)
  assert.ok(!verify.ready)
}
run('review: direct title change before publication lock aborts sync', async (ctx) => {
  const { pool, query, store } = ctx
  let edited = false
  const result = await outcome(() =>
    syncMedia(
      async (sql, args) => {
        if (sql.includes('pg_advisory_xact_lock(25002)')) {
          await pool.query("update works set title='Local edit' where id=0")
          edited = true
        }
        return query(sql, args)
      },
      store,
      apply,
    ),
  )
  assert.ok(edited)
  await evidence(ctx, result)
  assert.match(result.error, /catalog/)
})
async function second(media) {
  const path = join(media, 'second')
  await mkdir(path)
  const other = new LocalStorage(path)
  await other.initialize()
  return other
}
run('review: plan from empty A cannot authorize empty B', async (ctx) => {
  const other = await second(ctx.media)
  const { token } = await ctx.sync()
  const result = await outcome(() => syncMedia(ctx.query, other, { apply: true, expect: token }))
  await evidence(ctx, result)
  assert.match(result.error, /stale/)
})
const edits = {
  tags: "update work_tags set tag='altered' where work_id=0",
  'tag order': 'update work_tags set position=9 where work_id=10001 and position=0',
  palette: "update work_palette set tone='Scarlet' where work_id=0 and position=0",
  focus: 'update works set portrait_x=2 where id=0',
  description: "update releases set description='altered' where id='Nature'",
  membership:
    'delete from home_featured where work_id=4;delete from release_members where work_id=4',
  'member order': 'update release_members set position=9 where work_id=0',
  featured: 'update home_featured set position=99 where work_id=0',
  collections: 'update home_collections set position=99 where position=0',
  identities:
    "insert into catalog_identities(kind,public_id,slug) values('works','55555','reserved')",
  allocator: 'update work_allocator set next_id=next_id+1',
  revision: 'update catalog_revisions set active=false',
  themes: "insert into themes values('Extra')",
  swatches: 'update release_swatches set position=42 where position=0',
}
for (const [field, sql] of Object.entries(edits))
  run('reject direct edit to ' + field, async ({ pool, store, query }) => {
    await assert.rejects(
      syncMedia(
        async (text, params) => {
          if (text.includes('pg_advisory_xact_lock(25002)')) {
            const result = await pool.query(sql)
            assert.ok((Array.isArray(result) ? result.at(-1) : result).rowCount)
          }
          return query(text, params)
        },
        store,
        apply,
      ),
      /catalog|revision/,
    )
    assert.equal((await query('select * from published_media')).rowCount, 0)
    assert.equal((await query('select * from media_binding')).rowCount, 0)
  })
for (const options of [{}, { verify: true }, apply])
  run(
    'final check while waiting ' + JSON.stringify(options),
    async ({ pool, sync, query, store, file, start }) => {
      await sync(apply)
      const url = (await start()) + (await file(0, 'preview')).url
      const writer = await pool.connect()
      const before = await query('select * from published_media order by work_id,role')
      try {
        await writer.query('select pg_advisory_lock(25002)')
        await assert.rejects(
          syncMedia(
            async (sql, params) => {
              const pending = query(sql, params)
              if (sql.includes('pg_advisory_xact_lock(25002)')) {
                for (let n = 0; n < 100; n++) {
                  if (
                    (
                      await writer.query(
                        "select 1 from pg_locks where locktype='advisory' and objid=25002 and not granted and database=(select oid from pg_database where datname=current_database())",
                      )
                    ).rowCount
                  )
                    break
                  await new Promise((resolve) => setTimeout(resolve, 10))
                  assert.ok(n < 99)
                }
                await writer.query("update works set title='Local edit' where id=0")
                await writer.query('select pg_advisory_unlock(25002)')
              }
              return pending
            },
            store,
            options,
          ),
          /catalog/,
        )
        assert.deepEqual(
          (await query('select * from published_media order by work_id,role')).rows,
          before.rows,
        )
        assert.equal(
          (await query('select title from works where id=0')).rows[0].title,
          'Local edit',
        )
        assert.equal((await fetch(url, { method: 'HEAD' })).status, 200)
        await writer.query("update works set title='Moonveil' where id=0")
        assert.ok((await sync(apply)).ready)
      } finally {
        writer.release(true)
      }
    },
  )
run('fence direct writes between fingerprint and commit', async ({ pool, query, store }) => {
  let checked = false
  await syncMedia(
    async (sql, params) => {
      if (sql.startsWith('insert into published_media')) {
        await assert.rejects(
          pool.query(
            "begin;set local lock_timeout='100ms';update works set title='late' where id=0;commit",
          ),
          { code: '55P03' },
        )
        checked = true
      }
      return query(sql, params)
    },
    store,
    apply,
  )
  assert.ok(checked)
})
run(
  'same bytes on separate volumes, mismatched verification, cleanup, HEAD and 304',
  async ({ media, sync, store, file, start, query }) => {
    const other = await second(media)
    const path = join(media, 'second')
    assert.notEqual((await sync()).token, (await syncMedia(query, other)).token)
    await sync(apply)
    await cp(join(media, 'objects'), join(path, 'objects'), { recursive: true })
    const f = await file(0, 'preview')
    const { token } = await cleanup(query, store)
    await assert.rejects(cleanup(query, other, { apply: true, expect: token }), /storage_mismatch/)
    await assert.rejects(syncMedia(query, other, { verify: true }), /storage_mismatch/)
    await assert.rejects(syncMedia(query, other, apply), /storage_mismatch/)
    const wrong = await start(path)
    for (const method of ['GET', 'HEAD']) {
      const res = await fetch(wrong + f.url, {
        method,
        headers: { 'if-none-match': '"' + f.sha256 + '"' },
      })
      assert.equal(res.status, 503)
      assert.ok(!(await res.text()).includes(await other.identity()))
    }
    assert.equal((await fetch((await start()) + f.url, { method: 'HEAD' })).status, 200)
    assert.ok((await sync({ verify: true })).ready)
  },
)
run(
  'marker loss and substitution before commit fail closed, recovered marker works',
  async ({ media, store, query, sync, file, start }) => {
    const path = join(media, '.ndv-media')
    const marker = await readFile(path)
    const other = await second(media)
    await assert.rejects(
      syncMedia(
        async (sql, args) => {
          const r = await query(sql, args)
          if (sql.startsWith('insert into published_media'))
            await writeFile(path, 'ndv:1:' + (await other.identity()) + '\n')
          return r
        },
        store,
        apply,
      ),
      /storage_mismatch/,
    )
    assert.equal((await query('select * from published_media')).rowCount, 0)
    await writeFile(path, marker)
    await sync(apply)
    const url = (await start()) + (await file(0, 'thumb')).url
    await unlink(path)
    await assert.rejects(initialize(query, store, true), /initialization_required/)
    assert.equal((await fetch(url, { method: 'HEAD' })).status, 503)
    await writeFile(path, 'broken')
    assert.equal((await fetch(url, { headers: { 'if-none-match': '*' } })).status, 503)
    await writeFile(path, marker)
    assert.equal((await fetch(url, { method: 'HEAD' })).status, 200)
  },
)
run(
  'uninitialized dry run is inert, relocated root preserves identity',
  async ({ media, sync, query, store }) => {
    const empty = join(media, 'empty')
    await mkdir(empty)
    await assert.rejects(syncMedia(query, new LocalStorage(empty)), /initialization_required/)
    assert.deepEqual(await readdir(empty), [])
    await sync(apply)
    const moved = join(media, 'moved')
    await rename(empty, moved)
    await cp(join(media, 'objects'), join(moved, 'objects'), { recursive: true })
    await cp(join(media, '.ndv-media'), join(moved, '.ndv-media'))
    const volume = new LocalStorage(moved)
    assert.equal(await volume.identity(), await store.identity())
    assert.ok((await syncMedia(query, volume, { verify: true })).ready)
  },
)
run(
  'a lost writer session releases its lease and a retry reuses orphan links',
  async ({ pool, store, sync, query }) => {
    const lost = await pool.connect()
    let closed = false
    try {
      await assert.rejects(
        syncMedia(
          async (sql, args) => {
            if (sql.includes('pg_advisory_unlock_shared')) {
              lost.release(true)
              closed = true
              throw Error('disconnected')
            }
            return lost.query(sql, args)
          },
          store,
          apply,
        ),
        /disconnected/,
      )
    } finally {
      if (!closed) lost.release(true)
    }
    await query("begin;set local lock_timeout='3s';select pg_advisory_xact_lock(25003);commit")
    assert.equal((await query('select * from published_media')).rowCount, 0)
    assert.equal((await sync(apply)).created, 0)
  },
)
run(
  'newer import and sync win while earlier publication is pending',
  async ({ pool, store, sync, query, file, start }) => {
    await sync(apply)
    const url = (await start()) + (await file(0, 'preview')).url
    const secondClient = await pool.connect()
    try {
      const next = structuredClone(live)
      next.works[0].title = 'Second revision'
      await importCatalog(secondClient, next, apply)
      await assert.rejects(
        syncMedia(
          async (sql, args) => {
            if (sql.includes('pg_advisory_xact_lock_shared(25001)')) {
              next.works[0].title = 'Third revision'
              assert.equal((await importCatalog(secondClient, next, apply)).revision, '3')
              assert.equal((await fetch(url, { method: 'HEAD' })).status, 200)
              assert.ok(
                (await syncMedia(secondClient.query.bind(secondClient), store, apply)).ready,
              )
            }
            return query(sql, args)
          },
          store,
          apply,
        ),
        /revision/,
      )
      assert.equal((await query('select revision_id from media_binding')).rows[0].revision_id, '3')
      assert.equal((await fetch(url, { method: 'HEAD' })).status, 200)
    } finally {
      secondClient.release()
    }
  },
)
run(
  'cleanup checks the marker again immediately before deletion',
  async ({ media, sync, query, store }) => {
    await sync(apply)
    const staging = join(media, 'staging', 'a'.repeat(32) + '.part')
    await writeFile(staging, 'leftover')
    const marker = join(media, '.ndv-media')
    const original = await readFile(marker)
    const now = Date.now
    try {
      Date.now = () => now() + 48 * 3600000
      const { token, candidates } = await cleanup(query, store)
      assert.equal(candidates, 1)
      const remove = store.remove.bind(store)
      store.remove = async (...args) => {
        await writeFile(marker, 'broken')
        return remove(...args)
      }
      await assert.rejects(cleanup(query, store, { apply: true, expect: token }), /invalid_marker/)
      assert.equal(await readFile(staging, 'utf8'), 'leftover')
      await writeFile(marker, original)
      assert.ok((await sync({ verify: true })).ready)
    } finally {
      Date.now = now
    }
  },
)
run(
  'only one first publication can claim the database',
  async ({ media, pool, store, query, sync }) => {
    const other = await second(media)
    const client = await pool.connect()
    try {
      const results = await Promise.allSettled([
        sync(apply),
        syncMedia(client.query.bind(client), other, apply),
      ])
      assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
      assert.equal(results.find((r) => r.status === 'rejected').reason.message, 'storage_mismatch')
      const bound = (await query('select storage_id from media_binding')).rows[0].storage_id
      const winner = results[0].status === 'fulfilled' ? store : other
      assert.equal(await winner.identity(), bound)
      assert.ok((await syncMedia(query, winner, { verify: true })).ready)
    } finally {
      client.release()
    }
  },
)
run(
  'cleanup and real sync coordinate across independent clients',
  async ({ file, store, sync, query, pool }) => {
    await sync(apply)
    const thumb = await file(0, 'thumb')
    await unlink(thumb.path)
    const client = await pool.connect()
    const stage = store.stage.bind(store)
    let pending
    try {
      const { token } = await cleanup(query, store)
      store.stage = async (...args) => {
        const temp = await stage(...args)
        pending = cleanup(client.query.bind(client), store, { apply: true, expect: token })
        return temp
      }
      assert.equal((await sync(apply)).created, 1)
      assert.equal((await pending).removed, 0)
      await store.verify(thumb)
    } finally {
      client.release()
    }
  },
)
