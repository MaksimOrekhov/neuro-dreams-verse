import { disposable } from '../test/disposable.mjs'
import { importCatalog } from './catalog/import.mts'
import { live } from '../../app/src/content/live.ts'
import { publicRoot } from './catalog/source.mts'
import { copyFile, link, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { strict as assert } from 'node:assert'

async function synthetic(n, root) {
  const data = structuredClone(live)
  const sample = data.works.at(-1).variants.thumb
  const first = data.works[0]
  data.works = []
  data.releases = []
  for (let i = 0; i < n; i++) {
    const path = 'synthetic-' + i + '.webp'
    // Hard links only within this fixture. Stay below the Windows per-file limit.
    if (i % 500 === 0) await copyFile(join(publicRoot, sample.url), join(root, path))
    else await link(join(root, 'synthetic-' + (i - (i % 500)) + '.webp'), join(root, path))
    const file = { ...sample, url: './' + path }
    data.works.push({
      ...first,
      id: i,
      slug: 'test-' + i,
      title: 'Test ' + i,
      variants: { thumb: file, preview: file, download: file },
    })
    if (i % 25 === 0)
      data.releases.push({
        ...live.releases.find((r) => r.theme === first.theme),
        id: 'R' + i,
        slug: 'r-' + i,
        number: i + 1,
        cover: i,
        members: [],
      })
    data.releases.at(-1).members.push(i)
  }
  data.home = { latestCount: 4, collections: ['R0'], featured: [{ work: 0, release: 'R0' }] }
  return data
}

for (const n of process.argv.slice(2).length
  ? process.argv.slice(2).map(Number)
  : [live.works.length, 1000, 10000]) {
  if (![live.works.length, 1000, 10000].includes(n)) throw Error('Unsupported benchmark size')
  const root = n === live.works.length ? publicRoot : await mkdtemp('node_modules/catalog-bench-')
  try {
    const data = root === publicRoot ? structuredClone(live) : await synthetic(n, root)
    await disposable(async ({ pool, upgrade }) => {
      await upgrade()
      const client = await pool.connect()
      try {
        for (const [phase, expected] of [
          ['dry', 'planned'],
          ['first', 'applied'],
          ['repeat', 'unchanged'],
          ['edit', 'applied'],
        ]) {
          if (phase === 'edit') data.works[0].title = 'Revised title'
          let lockedAt,
            lockMs = 0
          const timings = {}
          const measured = {
            query: async (sql, params) => {
              const t = performance.now()
              const r = await client.query(sql, params)
              if (sql.includes('pg_advisory_xact_lock(25001)')) lockedAt = performance.now()
              if (lockedAt && (sql === 'commit' || sql === 'rollback'))
                lockMs = performance.now() - lockedAt
              const op = sql.trim().slice(0, 35)
              timings[op] = (timings[op] ?? 0) + performance.now() - t
              return r
            },
          }
          const { metrics, result } = await importCatalog(measured, data, {
            root,
            apply: phase !== 'dry',
          })
          assert.equal(result, expected)
          const { rows } = await client.query(
            'select pg_database_size(current_database()) as bytes',
          )
          console.log(
            JSON.stringify({
              n,
              phase,
              lockMs,
              slowest: Object.entries(timings).sort((a, b) => b[1] - a[1])[0],
              ...metrics,
              rss: process.memoryUsage().rss,
              maxRSSKiB: process.resourceUsage().maxRSS,
              bytes: Number(rows[0].bytes),
            }),
          )
        }
      } finally {
        client.release()
      }
    })
  } finally {
    if (root !== publicRoot) await rm(root, { recursive: true, force: true })
  }
}
