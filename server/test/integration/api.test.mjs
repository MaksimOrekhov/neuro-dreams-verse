import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApplication } from '../../src/application.ts'
import { database, settings } from '../../src/bootstrap.ts'
import { errorSchema } from '../../src/http/errors.ts'
import { maxJsonBytes } from '../../src/http/transport.ts'
import { probes } from './fixture.ts'

const path = '/api/v1/capabilities'
async function start(t, config = settings(), modules = []) {
  const events = []
  const app = await createApplication(config, (event) => events.push(event), modules)
  await app.listen(0, '127.0.0.1')
  let shutdown
  const stop = () => (shutdown ??= app.close())
  t.after(stop)
  const base = await app.getUrl()
  return {
    events,
    stop,
    get: (route, init) => fetch(base + route, { signal: AbortSignal.timeout(6000), ...init }),
  }
}

async function failure(response, status, code) {
  assert.equal(response.status, status)
  const error = errorSchema.parse(await response.json())
  assert.equal(error.code, code)
  assert.equal(error.requestId, response.headers.get('x-request-id'))
  assert.equal(error.retryable, status === 429 || status === 503)
  return error
}

test('public v1 contract, server request IDs, optional identity disabled and probes excluded', async (t) => {
  const { get } = await start(t)
  const first = await get(path, { headers: { 'x-request-id': 'client-value' } })
  assert.equal(first.status, 200)
  assert.deepEqual(await first.json(), { version: 'v1', maxJsonBytes })
  const bad = await failure(await get(path + '?unexpected=1'), 400, 'INVALID_REQUEST')
  assert.deepEqual(bad.fields, [{ field: '$', code: 'unrecognized_keys' }])
  assert.notEqual(first.headers.get('x-request-id'), bad.requestId)
  assert.notEqual(first.headers.get('x-request-id'), 'client-value')
  for (const route of [
    '/api/v2/capabilities',
    '/test',
    '/api/v1/me',
    '/swagger',
    '/openapi.json',
  ]) {
    await failure(await get(route), 404, 'NOT_FOUND')
  }
  const doc = JSON.parse(await readFile(new URL('../../openapi.json', import.meta.url)))
  assert.ok(doc.paths[path].get)
  assert.deepEqual(Object.keys(doc.paths).sort(), [
    '/api/v1/auth/login',
    '/api/v1/auth/logout',
    '/api/v1/auth/logout-all',
    '/api/v1/auth/register',
    path,
    '/api/v1/catalog',
    '/api/v1/desktop/catalog',
    '/api/v1/desktop/media/{name}',
    '/api/v1/me',
    '/api/v1/me/library',
    '/api/v1/me/library/operations',
    '/api/v1/releases/{slug}',
    '/api/v1/works/{slug}',
    '/media/v1/{name}',
  ])
  assert.deepEqual(Object.keys(doc.paths['/media/v1/{name}']).sort(), ['get', 'head'])
  assert.doesNotMatch(JSON.stringify(doc), /PGPASSWORD|ndv_bootstrap|\/health|\/test/)
})

test('strict JSON, body limit, same origin and allowlisted logging', async (t) => {
  const config = settings()
  const { get, events } = await start(t, config, [probes(() => {}, Promise.resolve())])
  const marker = 'private-probe-credential'
  const post = (body, headers = {}) =>
    get('/test?canary=' + marker, {
      method: 'POST',
      body,
      headers: {
        'content-type': 'application/json',
        origin: config.origin,
        authorization: 'Bearer ' + marker,
        cookie: 'sid=' + marker,
        ...headers,
      },
    })
  const ok = await post('{"count":3}')
  assert.equal(ok.status, 201)
  assert.deepEqual(await ok.json(), { count: 3 })
  for (const origin of ['null', config.origin + '.invalid', 'http://localhost:9000']) {
    await failure(await post('{}', { origin }), 403, 'FORBIDDEN')
  }
  await failure(await get('/test', { method: 'POST' }), 403, 'FORBIDDEN')
  await failure(await post('x', { 'content-type': 'text/plain' }), 415, 'UNSUPPORTED_MEDIA_TYPE')
  await failure(
    await post(JSON.stringify({ data: marker.repeat(maxJsonBytes / marker.length + 2) })),
    413,
    'PAYLOAD_TOO_LARGE',
  )
  await failure(await post('{' + marker), 400, 'INVALID_REQUEST')
  await failure(await post(JSON.stringify({ count: 2, password: marker })), 400, 'INVALID_REQUEST')
  const invalid = await failure(
    await post(JSON.stringify({ count: marker })),
    400,
    'INVALID_REQUEST',
  )
  assert.deepEqual(invalid.fields, [{ field: 'count', code: 'invalid_type' }])
  const unexpected = await failure(await get('/test/broken'), 500, 'INTERNAL_ERROR')
  assert.doesNotMatch(JSON.stringify([events, unexpected]), /private|password|Bearer|sid=|canary/)
  assert.equal(events.length, 11)
  assert.equal(new Set(events.map((e) => e.requestId)).size, events.length)
})

test('PostgreSQL and media recovery do not require restarting Nest', async (t) => {
  const config = settings()
  const admin = database(config)
  // Use only a temporary schema, never update the developer marker.
  const schema = 'ndv_' + randomUUID().replaceAll('-', '')
  await admin.query('CREATE SCHEMA ' + schema)
  t.after(async () => {
    try {
      await admin.query('DROP SCHEMA ' + schema + ' CASCADE')
    } finally {
      await admin.end()
    }
  })
  const dir = await mkdtemp(join(tmpdir(), 'ndv-ready-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const media = join(dir, 'media')
  const { get } = await start(t, {
    ...config,
    media,
    database: { ...config.database, options: '-c search_path=' + schema },
  })
  const ready = async () =>
    assert.deepEqual(await (await get('/health/ready')).json(), { status: 'ready' })
  const unavailable = async () => {
    await failure(await get('/health/ready'), 503, 'UNAVAILABLE')
    assert.deepEqual(await (await get('/health/live')).json(), { status: 'alive' })
  }
  await mkdir(media)
  await unavailable()
  await admin.query(
    'CREATE TABLE ' + schema + '.ndv_bootstrap AS SELECT version FROM public.ndv_bootstrap',
  )
  await ready()
  await admin.query('UPDATE ' + schema + '.ndv_bootstrap SET version = 999')
  await unavailable()
  await admin.query('UPDATE ' + schema + '.ndv_bootstrap SET version = 1')
  await ready()
  await rm(media, { recursive: true })
  await unavailable()
  await mkdir(media)
  await ready()
})

test('database unavailable leaves liveness intact and hides connection details', async (t) => {
  const config = settings()
  const { get } = await start(t, {
    ...config,
    database: { ...config.database, host: '127.0.0.1', port: 1 },
  })
  await failure(await get('/health/ready'), 503, 'UNAVAILABLE')
  assert.equal((await get('/health/live')).status, 200)
})

test('shutdown waits until an accepted request has finished', { timeout: 10000 }, async (t) => {
  let enter, release
  const entered = new Promise((resolve) => {
    enter = resolve
  })
  const gate = new Promise((resolve) => {
    release = resolve
  })
  const { get, stop } = await start(t, settings(), [probes(enter, gate)])
  const pending = get('/test/pending')
  await entered
  let closed = false
  const closing = stop().then(() => {
    closed = true
  })
  try {
    await new Promise((resolve) => setTimeout(resolve, 80))
    assert.equal(closed, false)
  } finally {
    release()
  }
  assert.deepEqual(await (await pending).json(), { done: true })
  await closing
  await assert.rejects(get('/health/live'))
})
