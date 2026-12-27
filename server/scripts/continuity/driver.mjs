// Disposable sidecar, loopback only. No driver, credentials or WebDAV service on the public network.
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
const api = 'http://127.0.0.1:4198'
const base = '/api/v1/'
let remote,
  session,
  works,
  running,
  batch,
  revision = '0',
  saved = false
const clock = () => performance.now()
async function storage(start) {
  if (!start) {
    const closed = once(remote, 'close')
    remote.kill()
    await closed
    return
  }
  remote = spawn('rclone', ['serve', 'webdav', '/tmp/objects', '--addr', '127.0.0.1:8390'], {
    stdio: 'ignore',
  })
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch('http://127.0.0.1:8390/')
      await r.arrayBuffer()
      return
    } catch {
      await delay(100)
    }
  }
  throw Error('mock')
}
async function request(path, data) {
  return fetch(api + path, {
    method: data ? 'POST' : 'GET',
    headers: {
      origin: api,
      'x-ndv-request': '1',
      ...(data && { 'content-type': 'application/json' }),
      ...(session && { cookie: session }),
    },
    body: data && JSON.stringify(data),
    signal: AbortSignal.timeout(12000),
  })
}
async function run(i, soak) {
  let turn = i
  do {
    const work = works[turn % works.length]
    const write = i === 0 && turn % 4 === 0
    const image = work.variants[turn % 5 === 1 ? 'download' : 'preview']
    const path = write
      ? base + 'me/library/operations'
      : turn % 2 === 0
        ? base + 'catalog'
        : image.url
    const body = write
      ? {
          operationId: randomUUID(),
          expectedRevision: revision,
          command: { type: saved ? 'unsave' : 'save', ids: [works[0].id] },
        }
      : undefined
    const start = clock()
    try {
      const r = await request(path, body)
      const ttfb = clock() - start
      const bytes = Buffer.from(await r.arrayBuffer())
      assert.equal(r.status, 200)
      if (write) {
        const result = JSON.parse(bytes)
        assert.equal(BigInt(result.revision), BigInt(revision) + 1n)
        revision = result.revision
        saved = !saved
        batch.writes++
      } else if (turn % 2 === 0) assert.equal(JSON.parse(bytes).catalog.works.length, works.length)
      else {
        assert.equal(bytes.length, image.bytes)
        batch.images++
      }
      batch.bytes += bytes.length
      batch.latency.push(clock() - start)
      batch.ttfb.push(ttfb)
    } catch {
      batch.errors++
    }
    turn++
    await delay(i === 0 ? (soak ? 550 : 225) : soak ? 350 : 60)
  } while (!batch.stop)
}
function pct(values, f) {
  values.sort((a, b) => a - b)
  return values[Math.ceil(values.length * f) - 1] ?? 0
}
async function action({ op, n, soak }) {
  if (op === 'down' || op === 'up') {
    await storage(op === 'up')
    return {}
  }
  if (op === 'init') {
    const auth = { username: 'reader', password: randomUUID() }
    const res = await request(base + 'catalog')
    works = (await res.json()).catalog.works
    assert.equal((await request(base + 'auth/register', auth)).status, 202)
    const login = await request(base + 'auth/login', auth)
    assert.equal(login.status, 200)
    session = login.headers.get('set-cookie').split(';')[0]
    return {}
  }
  if (op === 'slice' || op === 'stop') {
    if (op === 'stop') {
      batch.stop = true
      await running
    }
    const { latency, ttfb, bytes, errors, writes, images } = batch
    const ms = clock() - batch.start
    if (op === 'slice')
      batch = { start: clock(), latency: [], ttfb: [], bytes: 0, errors: 0, writes: 0, images: 0 }
    else {
      const read = await (await request(base + 'me/library')).json()
      assert.equal(read.revision, revision)
      assert.deepEqual(read.saved, saved ? [works[0].id] : [])
    }
    return {
      ms,
      requests: latency.length + errors,
      errors,
      writes,
      images,
      bytes,
      rps: (1000 * latency.length) / ms,
      p50: pct(latency, 0.5),
      p95: pct(latency, 0.95),
      p99: pct(latency, 0.99),
      ttfb95: pct(ttfb, 0.95),
      revision,
    }
  }
  if (op === 'start') {
    batch = { start: clock(), latency: [], ttfb: [], bytes: 0, errors: 0, writes: 0, images: 0 }
    running = Promise.all(Array.from({ length: n }, (_, i) => run(i, soak)))
    return {}
  }
  throw Error('unknown')
}
await mkdir('/tmp/objects')
await storage(true)
createServer(async (req, res) => {
  try {
    let raw = ''
    for await (const part of req) raw += part
    res.end(JSON.stringify(await action(JSON.parse(raw))))
  } catch {
    res.writeHead(500).end()
  }
}).listen(8391, '127.0.0.1')
