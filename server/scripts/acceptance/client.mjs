import { createServer } from 'node:http'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

const origin = 'http://127.0.0.1:4198'
const base = '/api/v1/'
const now = () => performance.now()
let tag, works, release, bodyBytes, session, credentials, revision
let reading
async function request(path, data, cookie, headers = {}) {
  return fetch(origin + path, {
    method: data ? 'POST' : 'GET',
    headers: {
      origin,
      'x-ndv-request': '1',
      ...(data && { 'content-type': 'application/json' }),
      ...(cookie && { cookie }),
      ...headers,
    },
    body: data && JSON.stringify(data),
    signal: AbortSignal.timeout(15000),
  })
}
async function init() {
  const res = await request(base + 'catalog')
  assert.equal(res.status, 200)
  tag = res.headers.get('etag')
  const bytes = await res.arrayBuffer()
  bodyBytes = bytes.byteLength
  const { catalog } = JSON.parse(Buffer.from(bytes).toString())
  works = catalog.works
  release = catalog.releases[0].id
  credentials = { username: 'reader', password: randomUUID() }
  session = undefined
  revision = '0'
  const registration = await request(base + 'auth/register', credentials)
  assert.equal(registration.status, 202)
  return { count: works.length }
}
function batch() {
  const metrics = {}
  async function measure(name, run) {
    const m = (metrics[name] ??= {
      times: [],
      headers: [],
      bytes: 0,
      limited: 0,
      errors: 0,
      timeouts: 0,
    })
    const start = now()
    try {
      const { res, expected, length, consume } = await run()
      const t = now()
      if (res.status === 429) {
        await res.arrayBuffer()
        m.limited++
        return
      }
      assert.equal(res.status, expected)
      let size = 0
      if (consume) {
        const data = await res.arrayBuffer()
        size = data.byteLength
        consume(JSON.parse(Buffer.from(data).toString()), res)
      } else if (res.body) for await (const chunk of res.body) size += chunk.length
      if (length != null) assert.equal(size, length)
      m.headers.push(t - start)
      m.times.push(now() - start)
      m.bytes += size
    } catch (e) {
      if (e.name === 'TimeoutError') m.timeouts++
      else m.errors++
    }
  }
  async function read(i, full) {
    const work = works[i % works.length]
    for (const name of full
      ? ['cold', 'warm', 'thumb', 'preview', 'download']
      : ['warm', 'download']) {
      const image = work.variants[name]
      await measure(name, async () => ({
        res: await request(
          image?.url ?? base + 'catalog',
          undefined,
          undefined,
          name === 'warm' ? { 'if-none-match': tag } : {},
        ),
        expected: name === 'warm' ? 304 : 200,
        length: image?.bytes ?? (name === 'warm' ? 0 : bodyBytes),
      }))
    }
  }
  async function account() {
    await measure('login', async () => ({
      res: await request(base + 'auth/login', credentials, session),
      expected: 200,
      consume: (_, r) => {
        session = r.headers.get('set-cookie').split(';')[0]
      },
    }))
    await measure('me', async () => ({
      res: await request(base + 'me', undefined, session),
      expected: 200,
    }))
    let target
    const ids = [works[0].id]
    for (const command of [
      { type: 'save', ids },
      { type: 'unsave', ids },
      { type: 'bookmark', releaseId: release },
      { type: 'undo' },
    ]) {
      const operationId = randomUUID()
      if (command.type === 'undo') command.target = target
      await measure(command.type, async () => ({
        res: await request(
          base + 'me/library/operations',
          { operationId, expectedRevision: revision, command },
          session,
        ),
        expected: 200,
        consume: (body) => {
          revision = body.revision
          target = operationId
        },
      }))
    }
  }
  return { metrics, read, account }
}
async function handle({ action, users, offset = 0 }) {
  if (action === 'init') return init()
  if (action === 'finish') {
    reading.done = true
    await reading.task
    return reading.metrics
  }
  const { read, account, metrics } = batch()
  if (action === 'begin') {
    const state = (reading = { metrics, done: false })
    state.task = Promise.all(
      Array.from({ length: users }, async (_, i) => {
        do {
          await read(i++, false)
          await delay(15)
        } while (!state.done)
      }),
    )
    return { started: true }
  }
  if (action === 'limit') {
    for (let i = 0; i < users; i += 10)
      await Promise.all(
        Array.from({ length: Math.min(10, users - i) }, () =>
          request(base + 'me', undefined, session).then(async (r) => {
            await r.arrayBuffer()
            assert.ok([200, 429].includes(r.status))
            metrics[r.status] = (metrics[r.status] ?? 0) + 1
          }),
        ),
      )
    return metrics
  }
  await Promise.all([account(), ...Array.from({ length: users }, (_, i) => read(i + offset, true))])
  return metrics
}
createServer(async (req, res) => {
  try {
    let input = ''
    for await (const part of req) input += part
    const result = await handle(JSON.parse(input))
    res.end(JSON.stringify(result))
  } catch (e) {
    console.error('Load driver failure', e.name)
    res.writeHead(500).end()
  }
}).listen(4199, '127.0.0.1')
