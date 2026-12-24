import { createRequire } from 'node:module'
import { get } from 'node:http'
import { gzipSync, brotliCompressSync } from 'node:zlib'
import { mkdtemp, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fixture } from '../test/media-fixture.mjs'
import { synthetic } from '../test/synthetic.mjs'
import { live } from '../../app/src/content/live.ts'
import { publicRoot } from './catalog/source.mts'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const { CatalogService, project, serialize, etag } = require('../src/catalog/service.ts')
const { CatalogRepository } = require('../src/catalog/repository.ts')
const { MediaAvailability } = require('../src/media/media.module.ts')
const now = () => performance.now()
function stats(values) {
  const sorted = [...values].sort((a, b) => a - b)
  return [0.5, 0.95].map((p) => Number(sorted[Math.ceil(sorted.length * p) - 1].toFixed(3)))
}
function time(fn) {
  fn()
  return stats(
    Array.from({ length: 20 }, () => {
      const t = now()
      fn()
      return now() - t
    }),
  )
}
function measure(object, key, values) {
  const original = object[key].bind(object)
  object[key] = async (...args) => {
    const t = now()
    const result = await original(...args)
    values.push(now() - t)
    return result
  }
}
function request(url, tag) {
  return new Promise((done, reject) => {
    const t = now()
    get(url, { headers: tag ? { 'If-None-Match': tag } : {} }, (res) => {
      const first = now() - t
      if (res.statusCode !== (tag ? 304 : 200)) reject(Error('HTTP ' + res.statusCode))
      res
        .on('error', reject)
        .on('end', () => done([first, now() - t]))
        .resume()
    }).on('error', reject)
  })
}
for (const n of [live.works.length, 20, 200, 1000]) {
  const root = n === live.works.length ? publicRoot : await mkdtemp(resolve('node_modules/synth-'))
  try {
    const data = root === publicRoot ? live : await synthetic(n, root)
    await fixture(
      async ({ sync, start, get: provider }) => {
        const result = await sync({ apply: true })
        assert.ok(result.ready)
        const base = (await start()) + '/api/v1/'
        const service = provider(CatalogService)
        const db = provider(CatalogRepository)
        const row = await db.current()
        const dto = project(row).full
        const json = serialize(dto)
        const tag = etag('catalog', json)
        const prime = await fetch(base + 'catalog')
        assert.equal(await prime.text(), json)
        assert.equal(prime.headers.get('etag'), tag)
        const sql = [],
          media = []
        measure(db, 'current', sql)
        measure(provider(MediaAvailability), 'verify', media)
        const runs = []
        for (const [name, path] of [
          ['cold', 'catalog'],
          ['warm', 'catalog'],
          ['304', 'catalog'],
          ['work', 'works/' + data.works[0].slug],
          ['release', 'releases/' + data.releases[0].slug],
        ]) {
          for (const parallel of [1, 10, 25]) {
            const samples = [],
              queries = [],
              memory = []
            for (let i = -1; i < (parallel === 1 ? 20 : 10); i++) {
              // Reset only the application cache. Keep connections and OS pages warm.
              if (name === 'cold') service.cached = undefined
              if (i === 0) sql.length = media.length = 0
              const before = sql.length
              const wave = await Promise.all(
                Array.from({ length: parallel }, () =>
                  request(base + path, name === '304' ? tag : undefined),
                ),
              )
              if (i >= 0) {
                samples.push(...wave)
                queries.push(sql.length - before)
                memory.push(process.memoryUsage().rss / 1048576)
              }
            }
            assert.equal(sql.length, 2 * media.length)
            runs.push([
              name,
              parallel,
              ...[
                queries,
                sql,
                media,
                samples.map((v) => v[0]),
                samples.map((v) => v[1]),
                memory,
              ].map(stats),
            ])
          }
        }
        console.log(
          JSON.stringify({
            n,
            unique: result.unique,
            bytes: Buffer.byteLength(json),
            gzip: gzipSync(json).length,
            br: brotliCompressSync(json).length,
            dto: time(() => project(row)),
            json: time(() => serialize(dto)),
            etag: time(() => etag('catalog', json)),
            runs,
            example:
              data === live
                ? {
                    work: dto.catalog.works.at(-1),
                    release: dto.catalog.releases[0],
                    home: dto.catalog.home,
                  }
                : undefined,
          }),
        )
      },
      data,
      root,
    )
  } finally {
    if (root !== publicRoot) await rm(root, { recursive: true, force: true, maxRetries: 4 })
  }
}
