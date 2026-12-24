import test from 'node:test'
import assert from 'node:assert/strict'
import { apiProvider, parsePublic, requestCatalog } from '../src/apiCatalog.ts'
import { snapshot, publication, degraded } from '../src/snapshot.ts'
import { live } from '../src/content/live.ts'
import { createHash } from 'node:crypto'
const valid = { schemaVersion: 1, revision: '1', catalog: structuredClone(live) }
for (const work of valid.catalog.works)
  for (const [role, file] of Object.entries(work.variants)) {
    const key = createHash('sha256').update(file.url).digest('hex')
    file.url = '/media/v1/' + [work.id, role, file.version, key].join('-') + '.webp'
  }
const response = (data = valid) =>
  Response.json(data, { headers: { etag: '"v' + data.revision + '"' } })
test('contract rejects partial, inconsistent and private responses before publication', () => {
  assert.equal(parsePublic(JSON.stringify(valid)).value.artworks.length, live.works.length)
  for (const change of [
    (d) => (d.schemaVersion = 2),
    (d) => (d.revision = 1),
    (d) => (d.revision = '9223372036854775808'),
    (d) => (d.catalog.version = 2),
    (d) => (d.catalog.home.featured[0].release = 'Missing'),
    (d) => d.catalog.releases[0].members.pop() && d.catalog.releases[0].members.push(123456),
    (d) => (d.catalog.releases[0].cover = 1),
    (d) => delete d.catalog.works[0].variants.download,
    (d) => d.catalog.works[0].variants.preview.version++,
    (d) => (d.catalog.works[1].slug = 'invalid slug'),
    (d) => (d.catalog.works[0].variants.thumb.url = 'https://invalid.test/image.webp'),
    (d) => (d.catalog.works[0].seed = 123),
    (d) => (d.catalog.works[0].variants.thumb.width = 0),
    (d) => (d.catalog.works[0].id = 1),
  ]) {
    const data = structuredClone(valid)
    change(data)
    assert.throws(() => parsePublic(JSON.stringify(data)))
  }
})
test('conditional requests need a usable body, retry unconditionally only once', async (t) => {
  const headers = []
  let count = 0
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/v1/catalog')
    headers.push(options.headers)
    return ++count === 2 ? response() : new Response(null, { status: 304 })
  })
  const get = (prev) => requestCatalog('local', prev, new AbortController().signal)
  const first = await get()
  assert.equal((await get(first)).value, first.value)
  await assert.rejects(get())
  assert.deepEqual(headers, [{}, {}, { 'If-None-Match': '"v1"' }, {}, {}])
})
test('bad status, HTML and invalid JSON do not replace a validated snapshot', async (t) => {
  let result = response()
  t.mock.method(globalThis, 'fetch', async () => result)
  const provider = apiProvider('local')
  await provider.refresh()
  const first = snapshot.value
  assert.equal(first.mode, 'api')
  for (result of [
    new Response('<html>'),
    new Response('{', { headers: { etag: '"bad"', 'content-type': 'application/json' } }),
    ...[404, 500, 503].map((status) => new Response(null, { status })),
  ]) {
    await provider.refresh()
    assert.ok(degraded.value)
    assert.equal(snapshot.value, first)
  }
  provider.dispose()
  publication.value = undefined
})
test('slow and disposed requests cannot publish stale results', async (t) => {
  const pending = []
  t.mock.method(globalThis, 'fetch', () => new Promise((resolve) => pending.push(resolve)))
  const provider = apiProvider('local')
  const next = () => new Promise((resolve) => setTimeout(resolve, 1))
  const stale = provider.refresh()
  await next()
  const fresh = provider.refresh()
  await next()
  const newer = structuredClone(valid)
  newer.revision = '2'
  newer.catalog.works[0].title = 'Second'
  pending[1](response(newer))
  await fresh
  pending[0](response())
  await stale
  assert.equal(snapshot.value.byId.get(0).name, 'Second')
  const final = provider.refresh()
  await next()
  provider.dispose()
  pending[2](response({ ...valid, revision: '3' }))
  await final
  assert.equal(snapshot.value.byId.get(0).name, 'Second')
  publication.value = undefined
})
test('timeout preserves a usable bundled snapshot', async (t) => {
  t.mock.method(
    globalThis,
    'fetch',
    (_, options) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => resolve(response()), 1000)
        options.signal.addEventListener('abort', () => {
          clearTimeout(timer)
          reject(options.signal.reason)
        })
      }),
  )
  const provider = apiProvider('local', 10)
  await provider.refresh()
  assert.equal(snapshot.value.mode, 'static')
  assert.ok(degraded.value)
  provider.dispose()
})
