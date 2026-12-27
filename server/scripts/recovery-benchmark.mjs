import { synthetic } from '../test/synthetic.mjs'
import { live } from '../../app/src/content/live.ts'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { mkdtemp, rm } from 'node:fs/promises'
import { createHash } from 'node:crypto'
const fromApp = createRequire(new URL('../../app/package.json', import.meta.url))
const { createServer } = await import(pathToFileURL(fromApp.resolve('vite')))
const browser = await fromApp('@playwright/test').chromium.launch({
  args: ['--enable-precise-memory-info'],
})
process.env.VITE_CATALOG_MODE = 'api'
let mode, body, heads
const vite = await createServer({
  root: resolve('../app'),
  server: { host: '127.0.0.1', port: 0 },
  plugins: [
    {
      name: 'recovery-bench',
      enforce: 'pre',
      transform(code, id) {
        if (id.endsWith('/src/apiCatalog.ts'))
          return code.replace("performance.clearMarks('catalog-validation')", 'void 0')
        if (id.endsWith('/src/catalog.ts'))
          return code.replace(
            'validateManifest(data, mode)',
            "performance.mark('start-check'); validateManifest(data, mode); performance.measure('manifest','start-check')",
          )
      },
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.url === '/api/v1/catalog') {
            if (['503', 'outage'].includes(mode)) {
              res.statusCode = 503
              return res.end()
            }
            const etag = '"' + body.revision + '"'
            res.setHeader('etag', etag)
            if (req.headers['if-none-match'] === etag) {
              res.statusCode = 304
              return res.end()
            }
            res.setHeader('Content-Type', 'application/json')
            return res.end(JSON.stringify(body))
          }
          if (req.url.startsWith('/media/v1/')) {
            if (req.method === 'HEAD') heads++
            if (mode === 'outage') {
              res.statusCode = 503
              return res.end()
            }
            req.url = live.works.at(-1).variants.thumb.url.slice(1)
          }
          next()
        })
      },
    },
  ],
})
const root = await mkdtemp(resolve('node_modules/recovery-'))
try {
  await vite.listen()
  for (const n of [9, 20, 200, 1000]) {
    const catalog =
      n === 9 ? structuredClone(live) : await synthetic(n, await mkdtemp(resolve(root, 'sample-')))
    for (const work of catalog.works)
      for (const [role, file] of Object.entries(work.variants)) {
        const hash = createHash('sha256').update(file.url).digest('hex')
        work.variants[role] = {
          ...file,
          url: '/media/v1/' + [work.id, role, file.version, hash].join('-') + '.webp',
        }
      }
    body = { schemaVersion: 1, revision: '2', catalog }
    const page = await browser.newPage()
    await page.addInitScript(() => {
      const open = globalThis.IDBFactory.prototype.open
      globalThis.IDBFactory.prototype.open = function (...args) {
        const start = performance.now()
        const request = open.apply(this, args)
        request.addEventListener('success', () => {
          const db = request.result
          const transaction = db.transaction
          db.transaction = function (...args) {
            const tx = transaction.apply(this, args)
            tx.addEventListener('complete', () => performance.measure(tx.mode, { start }))
            return tx
          }
        })
        return request
      }
    })
    for (mode of ['cold', 'warm', 'corrupt', 'repair', '503', 'outage', 'retry', 'rollback']) {
      heads = 0
      let start = 0
      // Restore an independent valid baseline before outage measurements even
      // when the original version fails to repair the corrupt record.
      if (mode === 'corrupt' || mode === 'repair')
        await page.evaluate(
          (repair) =>
            new Promise((done) => {
              const req = globalThis.indexedDB.open('ndv.public')
              req.onsuccess = () => {
                const tx = req.result.transaction('snapshots', 'readwrite')
                const store = tx.objectStore('snapshots')
                const all = store.getAll()
                all.onsuccess = () => {
                  const r = all.result[0]
                  if (repair) store.delete(r.source)
                  else store.put({ ...r, body: '{', revision: '999' }, r.source)
                }
                tx.oncomplete = () => {
                  req.result.close()
                  done()
                }
              }
            }),
          mode === 'repair',
        )
      if (mode === 'repair') {
        await page.reload()
        await page.locator('.deck h1').waitFor()
        await page.waitForTimeout(150)
        continue
      }
      if (mode === 'rollback') body.revision = '1'
      if (mode === 'retry') {
        start = await page.evaluate(() => {
          performance.clearResourceTimings()
          performance.clearMeasures()
          performance.clearMarks()
          return performance.now()
        })
        await page.locator('.catalog-note button').click()
        await page.locator('.catalog-note').waitFor({ state: 'detached' })
      } else if (mode === 'cold') await page.goto(vite.resolvedUrls.local[0])
      else await page.reload()
      await page.locator('.deck h1').waitFor({ timeout: 8000 })
      const elapsed = await page.evaluate(async () => {
        await globalThis.document.querySelector('.deck [data-current=true] img').decode()
        return performance.now()
      })
      await page.waitForTimeout(150)
      const result = await page.evaluate(() => {
        const entries = performance.getEntriesByType('resource')
        const sum = (name) =>
          performance.getEntriesByName(name).reduce((a, e) => a + (e.detail ?? e.duration), 0)
        return {
          api: entries.filter((e) => e.name.endsWith('/api/v1/catalog')).length,
          probes: entries.filter(
            (e) => e.initiatorType === 'fetch' && e.name.includes('/media/v1/'),
          ).length,
          bytes: entries.reduce((a, e) => a + e.transferSize, 0),
          validation: sum('manifest') + sum('catalog-validation'),
          read: sum('readonly'),
          write: sum('readwrite'),
          heap: performance.memory.usedJSHeapSize / 1048576,
          degraded: !!globalThis.document.querySelector('.catalog-note'),
        }
      })
      console.log(
        JSON.stringify({ n, mode, ms: elapsed - start, heads, ...result }, (_, v) =>
          typeof v === 'number' ? +v.toFixed(2) : v,
        ),
      )
    }
    await page.close()
  }
} finally {
  await browser.close()
  await vite.close()
  await rm(root, { recursive: true, force: true })
}
