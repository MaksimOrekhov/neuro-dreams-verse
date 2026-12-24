import { request, Agent } from 'node:http'
import { execFileSync } from 'node:child_process'
import { open, copyFile, mkdtemp, rm, unlink, readdir } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { live } from '../../app/src/content/live.ts'
import { publicRoot } from './catalog/source.mts'
import { syncMedia } from './catalog/media.mts'
import { fixture } from '../test/media-fixture.mjs'
import { synthetic } from '../test/synthetic.mjs'
import assert from 'node:assert/strict'

const now = () => performance.now()
const handles = async () =>
  process.platform === 'win32'
    ? Number(
        execFileSync('powershell.exe', [
          '-NoProfile',
          '-Command',
          '(Get-Process -Id ' + process.pid + ').HandleCount',
        ]),
      )
    : (await readdir('/proc/self/fd')).length
const rss = () => process.memoryUsage().rss
// Instrument positional WebP reads only in this isolated benchmark process.
const probe = await open(import.meta.filename)
const prototype = Object.getPrototypeOf(probe)
await probe.close()
const read = prototype.read
const active = new Set()
let io
prototype.read = async function (...args) {
  if (!active.has(this)) {
    active.add(this)
    this.once('close', () => active.delete(this))
  }
  io.peak = Math.max(io.peak, active.size)
  const result = await read.apply(this, args)
  io.calls++
  io.bytes += result.bytesRead
  return result
}
function reset() {
  io = { calls: 0, bytes: 0, peak: 0 }
}
reset()
async function http(start, file) {
  let url = (await start()) + file.url
  const agent = new Agent({ keepAlive: true, maxSockets: 25 })
  for (const method of ['GET', 'HEAD', '304']) {
    for (const parallel of [1, 10, 25]) {
      for (const warm of [false, true]) {
        const send = () =>
          new Promise((done, reject) => {
            const initial = now()
            const req = request(
              url,
              {
                method: method === 'HEAD' ? 'HEAD' : 'GET',
                agent: warm ? agent : false,
                headers: method === '304' ? { 'If-None-Match': '"' + file.sha256 + '"' } : {},
              },
              (res) => {
                const first = now() - initial
                let bytes = 0
                res.on('data', (b) => (bytes += b.length))
                res.on('error', reject)
                res.on('end', () =>
                  done({ status: res.statusCode, bytes, first, total: now() - initial }),
                )
              },
            )
            req.on('error', reject)
            req.end()
          })
        const batch = () => Promise.all(Array.from({ length: parallel }, send))
        if (warm) await batch()
        reset()
        const cpu = process.cpuUsage()
        const results = []
        while (results.length < 100) {
          // Cold application and pool per batch. Leave the workstation's OS cache alone.
          if (!warm) url = (await start()) + file.url
          results.push(...(await batch()))
        }
        const used = process.cpuUsage(cpu)
        for (const r of results) {
          assert.equal(r.status, method === '304' ? 304 : 200)
          assert.equal(r.bytes, method === 'GET' ? file.bytes : 0)
        }
        function stats(key) {
          const sorted = results.map((r) => r[key]).sort((a, b) => a - b)
          return [sorted[49], sorted[94]].map((n) => Number(n.toFixed(2)))
        }
        console.log(
          JSON.stringify({
            method,
            parallel,
            warm,
            ...io,
            cpuMs: (used.user + used.system) / 100000,
            first: stats('first'),
            total: stats('total'),
            rss: rss(),
            handles: await handles(),
          }),
        )
      }
    }
  }
  agent.destroy()
  await new Promise((resolve) => setTimeout(resolve, 300))
  console.log(
    JSON.stringify({ settled: true, active: active.size, handles: await handles(), rss: rss() }),
  )
}
for (const n of [live.works.length, 1000, 10000]) {
  const root = n === live.works.length ? publicRoot : await mkdtemp(resolve('node_modules/synth-'))
  try {
    const data = root === publicRoot ? structuredClone(live) : await synthetic(n, root)
    await fixture(
      async ({ query, store, file, start, load }) => {
        for (const phase of [
          'first',
          'repeat',
          'repeat',
          'repeat',
          'verify',
          'verify',
          'verify',
          'one',
        ]) {
          if (phase === 'one') {
            if (root === publicRoot) await unlink((await file(10001, 'thumb')).path)
            else {
              const sample = live.works[0].variants.thumb
              await copyFile(join(publicRoot, sample.url), join(root, 'extra.webp'))
              data.works[0].variants.preview = { ...sample, url: './extra.webp', version: 2 }
              await load(data)
            }
          }
          reset()
          let initialFingerprintMs = 0,
            fingerprintMs = 0
          let count = 0,
            lock = 0,
            locked = 0,
            lease = 0,
            writing = 0
          const measured = async (sql, params) => {
            count++
            const before = now()
            const r = await query(sql, params)
            if (sql.includes('string_agg') && sql.includes('work_allocator')) {
              if (locked) fingerprintMs = now() - before
              else initialFingerprintMs = now() - before
            }
            if (sql.includes('pg_advisory_xact_lock')) locked = now()
            if (sql.includes('pg_advisory_lock_shared')) writing = now()
            if (sql.includes('pg_advisory_unlock_shared')) lease = now() - writing
            if (locked && sql === 'commit') lock = now() - locked
            return r
          }
          const sourceBytes = [
            ...new Map(
              data.works.flatMap((w) => Object.values(w.variants).map((v) => [v.url, v.bytes])),
            ).values(),
          ].reduce((a, b) => a + b, 0)
          const t = now()
          const report = await syncMedia(measured, store, {
            root,
            verify: phase === 'verify',
            apply: phase !== 'verify',
          })
          assert.ok(report.ready)
          const { bytes, logicalBytes, created, unique } = report
          console.log(
            JSON.stringify({
              n,
              phase,
              initialFingerprintMs,
              fingerprintMs,
              objectReads: io.calls,
              objectBytes: io.bytes,
              ms: now() - t,
              lock,
              lease,
              count,
              bytes,
              logicalBytes,
              sourceBytes: phase === 'verify' ? 0 : sourceBytes,
              unique,
              created,
              rss: rss(),
              peak: process.resourceUsage().maxRSS * 1024,
            }),
          )
        }
        if (root === publicRoot) await http(start, await file(10001, 'download'))
      },
      data,
      root,
    )
  } finally {
    if (root !== publicRoot) await rm(root, { recursive: true, force: true, maxRetries: 4 })
  }
}
prototype.read = read
assert.equal(active.size, 0)
