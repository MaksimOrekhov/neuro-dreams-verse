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
  t.mock.method(globalThis, 'fetch', async (url) =>
    url.startsWith('/media/')
      ? new Response('thumb', { headers: { 'content-type': 'image/webp' } })
      : result,
  )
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

for (const from of ['2', '10'])
  test('rollback from ' + from + ' requires identical unconditional confirmation', async (t) => {
    const headers = []
    t.mock.method(globalThis, 'fetch', async (_, opts) => {
      headers.push(opts.headers)
      return headers.length === 1 ? response({ ...valid, revision: from }) : response()
    })
    const signal = new AbortController().signal
    const prior = await requestCatalog('local', undefined, signal)
    assert.equal((await requestCatalog('local', prior, signal)).revision, '1')
    assert.deepEqual(headers, [{}, { 'If-None-Match': '"v' + from + '"' }, {}])
  })
test('rollback confirmation rejects changed content, changed validators, 304 and cancellation', async (t) => {
  const queue = []
  t.mock.method(globalThis, 'fetch', async () => queue.shift()())
  const job = new AbortController()
  const get = (prev) => requestCatalog('local', prev, job.signal)
  queue.push(() => response({ ...valid, revision: '2' }))
  const prior = await get()
  for (const confirm of [
    () =>
      new Response(JSON.stringify(valid, null, 2), {
        headers: { etag: '"v1"', 'content-type': 'application/json' },
      }),
    () => Response.json(valid, { headers: { etag: '"other"' } }),
    () => new Response(null, { status: 304 }),
    () => {
      job.abort()
      return response()
    },
  ]) {
    queue.push(() => response(), confirm)
    await assert.rejects(get(prior))
    assert.equal(queue.length, 0)
  }
})
test('same revision accepts a new validator but rejects conflicting reuse', async (t) => {
  let value = response()
  t.mock.method(globalThis, 'fetch', async () => value)
  const get = (prev) => requestCatalog('local', prev, new AbortController().signal)
  const prior = await get()
  const data = structuredClone(valid)
  data.catalog.works[0].title = 'Changed'
  value = response(data)
  await assert.rejects(get(prior), /Conflicting/)
  value = Response.json(data, { headers: { etag: '"different"' } })
  assert.equal((await get(prior)).value.byId.get(0).name, 'Changed')
})
test('repeated, preview and obsolete media errors cannot count as separate thumbnails', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => response())
  const provider = apiProvider('local')
  await provider.refresh()
  const [a, b, c] = snapshot.value.artworks
  for (const item of [a, b, c]) {
    provider.unavailable(item.src)
    provider.unavailable(item.variants.thumb.url.replace('-1-', '-999-'))
    provider.unavailable(a.variants.thumb.url)
  }
  assert.equal(snapshot.value.mode, 'api')
  provider.unavailable(b.variants.thumb.url)
  assert.equal(snapshot.value.mode, 'api')
  provider.unavailable(c.variants.thumb.url)
  assert.equal(snapshot.value.mode, 'static')
  provider.dispose()
})

test('immutable browser hits cannot conceal a stopped server', async (t) => {
  let online = true
  let probes = 0
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (online) return response()
    if (url.startsWith('/media/')) {
      probes++
      if (options.cache !== 'reload')
        return new Response('cached', { headers: { 'content-type': 'image/webp' } })
    }
    throw Error('Stopped')
  })
  const provider = apiProvider('local')
  await provider.refresh()
  online = false
  await provider.refresh()
  assert.equal(probes, 3)
  assert.equal(snapshot.value.mode, 'static')
  provider.dispose()
})

test('reapplying a cached publication retains outstanding failures until actual image loads', async (t) => {
  let offline = false
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.startsWith('/media/'))
      return new Response('thumb', { headers: { 'content-type': 'image/webp' } })
    return offline ? new Response(null, { status: 503 }) : response()
  })
  const provider = apiProvider('local')
  await provider.refresh()
  const first = snapshot.value
  const [a, b, c] = first.artworks.map((item) => item.variants.thumb.url)
  provider.unavailable(a)
  let recoveries = 0
  const confirmed = () => recoveries++
  offline = true
  await provider.refresh(confirmed)
  await provider.refresh(confirmed)
  assert.equal(recoveries, 0)
  assert.equal(snapshot.value, first)
  offline = false
  await provider.refresh(confirmed)
  assert.equal(recoveries, 1)
  assert.equal(snapshot.value, first)
  provider.unavailable(b)
  provider.unavailable(c)
  assert.equal(snapshot.value.mode, 'static')
  provider.dispose()
})

test('API and static projections share corrections and honor explicit themes', () => {
  const data = structuredClone(valid)
  const read = () => parsePublic(JSON.stringify(data)).value
  assert.deepEqual(read().byId.get(10006).themes, ['Fashion'])
  const release = data.catalog.releases.find((r) => r.id === 'in-the-round')
  release.themes = ['Celestial', 'Sci-Fi']
  assert.deepEqual(read().byId.get(10006).themes, release.themes)
  release.themes.push('Sci-Fi')
  assert.throws(read, /themes/)
})
