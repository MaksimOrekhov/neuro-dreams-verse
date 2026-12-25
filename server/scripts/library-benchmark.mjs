import assert from 'node:assert/strict'
import pg from 'pg'
import { disposable } from '../test/disposable.mjs'
import { identity } from '../test/identity-http.mjs'
import { account, op } from '../test/library-http.mjs'

// Instrument the isolated Node process only. Count protocol queries including
// BEGIN and COMMIT. Never capture bind values, SQL text or account identifiers.
const original = pg.Client.prototype.query
let metrics
const locked = new WeakMap()
pg.Client.prototype.query = function (statement, ...args) {
  const sample = metrics
  const response = original.call(this, statement, ...args)
  if (!sample) return response
  sample.queries++
  const text = typeof statement === 'string' ? statement : statement.text
  if (!response?.then) return response
  return response.then((value) => {
    if (/for (update|share) of/i.test(text)) locked.set(this, performance.now())
    if (/^commit/i.test(text) && locked.has(this)) {
      sample.lock = Math.max(sample.lock, performance.now() - locked.get(this))
      locked.delete(this)
    }
    return value
  })
}
const bytes = (value) => Buffer.byteLength(JSON.stringify(value))
const ids = (n) => Array.from({ length: n }, (_, i) => i)
const fixed = (n) => Number(n.toFixed(2))
const sizeSql = `select sum(pg_table_size(oid)) as tables,sum(pg_indexes_size(oid)) as indexes,
 sum(pg_total_relation_size(oid)) filter(where relname='library_receipts') as receipts
 from pg_class where relnamespace='public'::regnamespace and relname in ('libraries','library_versions','library_receipts','saved_works','release_bookmarks','library_folders','folder_members')`
for (const n of [10, 100, 1000, 10000]) {
  await disposable(async ({ pool, runtime, upgrade }) => {
    await upgrade()
    await pool.query("insert into themes values('Myth')")
    await pool.query(`insert into works(id,slug,title,theme,published_at,alt,tint,hair,light,portrait_x,portrait_y,landscape_x,landscape_y)
 select i,'work-'||i,'Test','Myth',current_date,'Alt','#112233','Black','Soft',0,100,33,66 from generate_series(0,10001) i`)
    await identity(runtime, async (http) => {
      const user = await account(http, 'alice'),
        peer = await account(http, 'bob')
      let revision = '0',
        other = '0'
      const run = async (command) => {
        const result = await user.execute(op(revision, command))
        revision = result.revision
        return result
      }
      for (let i = 0; i < n; i += 1000)
        await run({ type: 'save', ids: ids(Math.min(n - i, 1000)).map((k) => k + i) })
      assert.equal((await user.read()).saved.length, n)
      const sizes = async () => (await pool.query(sizeSql)).rows[0]
      const base = await sizes()
      const samples = new Map()
      async function measure(label, action) {
        const start = performance.now()
        metrics = { lock: 0, queries: 0 }
        const value = await action()
        const ms = performance.now() - start
        const row = { ...metrics, ms, bytes: bytes(value) }
        metrics = undefined
        assert.ok(row.lock > 0 && row.queries > 0)
        if (!samples.has(label)) samples.set(label, [])
        samples.get(label).push(row)
        return value
      }
      const rss = process.memoryUsage.rss()
      let peak = rss
      const timer = setInterval(() => {
        peak = Math.max(peak, process.memoryUsage.rss())
      }, 2)
      try {
        for (let i = 0; i < 10; i++) {
          await measure('get', () => user.read())
          await measure('save', () => run({ type: 'save', ids: [10001] }))
          await measure('unsave', () => run({ type: 'unsave', ids: [10001] }))
          const { folderId } = await measure('create', () =>
            run({ type: 'createFolder', name: 'new' }),
          )
          await measure('rename', () => run({ type: 'renameFolder', folderId, name: 'folder' + i }))
          await measure('pair', () =>
            Promise.all([
              run({ type: 'save', ids: [10001] }),
              peer.execute(op(other, { type: i % 2 ? 'unsave' : 'save', ids: [0] })).then((r) => {
                other = r.revision
                return r
              }),
            ]),
          )
          await run({ type: 'unsave', ids: [10001] })
        }
        const seeded = await sizes()
        if (n < 1000) await run({ type: 'save', ids: ids(1000) })
        const { folderId } = await run({ type: 'createFolder', name: 'bulk' })
        for (let i = 0; i < 10; i++) {
          for (const count of [100, 1000]) {
            const works = ids(count)
            await measure('add' + count, () => run({ type: 'add', folderId, ids: works }))
            if (count === 1000) {
              const target = await measure('bulkUnsave', () => run({ type: 'unsave', ids: works }))
              const body = op(revision, { type: 'undo', target: target.operationId })
              const result = await measure('undo', () => user.execute(body))
              revision = result.revision
              await measure('retryUndo', () => user.execute(body))
            }
            await run({ type: 'remove', folderId, ids: works })
          }
        }
        const final = await sizes()
        console.log(
          JSON.stringify({
            n,
            base,
            seeded,
            final,
            peakMiB: fixed(peak / 1048576),
            growthMiB: fixed((peak - rss) / 1048576),
          }),
        )
        for (const [label, rows] of samples) {
          const distribution = (field) =>
            [4, 9].map((index) => fixed(rows.map((r) => r[field]).sort((a, b) => a - b)[index]))
          console.log(
            JSON.stringify({
              n,
              label,
              ms: distribution('ms'),
              lock: distribution('lock'),
              queries: distribution('queries'),
              bytes: distribution('bytes'),
            }),
          )
        }
      } finally {
        clearInterval(timer)
      }
      if (n === 10000) {
        await pool.query(
          'analyze saved_works;analyze library_receipts;analyze folder_members;analyze library_versions',
        )
        const {
          rows: [{ owner, operation_id }],
        } = await pool.query('select owner,operation_id from library_receipts limit 1')
        for (const [label, query, params] of [
          ['get', 'select work_id,rank from saved_works where owner=$1 order by rank', [owner]],
          [
            'receipt',
            'select result from library_receipts where owner=$1 and operation_id=$2',
            [owner, operation_id],
          ],
          ['member', 'select work_id from folder_members where owner=$1 and work_id=0', [owner]],
          [
            'clock',
            'select revision from library_versions where owner=$1 and entity=$2',
            [owner, 's:0'],
          ],
        ]) {
          const row = (await pool.query('explain (analyze,buffers,format json) ' + query, params))
            .rows[0]['QUERY PLAN'][0]
          const plan = row.Plan
          console.log(
            JSON.stringify({
              label,
              node: plan['Node Type'],
              rows: plan['Actual Rows'],
              index: plan['Index Name'],
              ms: row['Execution Time'],
              hits: plan['Shared Hit Blocks'],
            }),
          )
        }
      }
    })
  })
}
