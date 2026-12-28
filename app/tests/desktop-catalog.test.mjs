import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { loadDesktop, parseDesktop } from '../src/desktopCatalog.ts'
import { sameRecord } from '../src/catalogCache.ts'
import { desktopAssets } from '../scripts/desktop-static.mjs'
import { importDesktopEdition } from '../scripts/desktop-import.mjs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const fixture = fileURLToPath(new URL('../fixtures/desktop/edition.json', import.meta.url))
const sha = (body) => createHash('sha256').update(body).digest('hex')
function response(snapshot) {
  const body = JSON.stringify(snapshot)
  return new Response(body, {
    headers: { 'Content-Type': 'application/json', etag: '"' + sha(body) + '"' },
  })
}
function setup() {
  const records = new Map([['mobile', 'old']])
  const store = async (key, write) => {
    const record = records.get(key)
    const conflict = !!write && !sameRecord(write.expected, record)
    if (write && !conflict) records.set(key, write.entry)
    return { record, conflict }
  }
  const load = (request, options = {}) =>
    loadDesktop({
      base: 'https://example.test/ndv/',
      mode: 'api',
      enabled: true,
      signal: AbortSignal.timeout(30000),
      store,
      request,
      ...options,
    })
  return { records, load }
}
async function stage(t) {
  const dir = await mkdtemp(join(tmpdir(), 'ndv-stage-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return { dir, snapshot: await importDesktopEdition(dir, fixture) }
}
test('static projection excludes private files and refuses corrupted media before emitting', async (t) => {
  const { dir, snapshot } = await stage(t)
  const assets = new Map()
  await desktopAssets(dir, (path, body) => assets.set(path, body))
  assert.equal(assets.size, 10)
  const json = assets.get('desktop/catalog.json')
  assert.deepEqual(parseDesktop(json), snapshot)
  const qhd = snapshot.editions[0].works[0].downloads.qhd
  assert.equal(sha(assets.get('desktop/' + qhd.path)), qhd.sha256)
  const { load, records } = setup()
  assert.equal(await load(() => assert.fail(), { enabled: false }), undefined)
  assert.equal(records.size, 1)
  const { mediaUrl } = await load(
    (url) => {
      assert.equal(url, 'https://example.test/ndv/desktop/catalog.json')
      return new Response(json, { headers: { 'content-type': 'application/json' } })
    },
    { mode: 'static' },
  )
  assert.equal(mediaUrl(qhd), 'https://example.test/ndv/desktop/' + qhd.path)
  await writeFile(join(dir, qhd.path), 'corrupt')
  await assert.rejects(
    desktopAssets(dir, () => assert.fail()),
    /byte count/,
  )
})
test('conditional API, withdrawal, corrupt cache, offline fallback and recovery', async (t) => {
  const { snapshot } = await stage(t)
  const { records, load } = setup()
  const first = await load(() => response(snapshot))
  assert.equal(first.stale, false)
  const [key] = [...records.keys()].filter((k) => k !== 'mobile')
  assert.equal(records.get('mobile'), 'old')
  assert.deepEqual(
    (
      await load((url, init) => {
        assert.equal(url, 'https://example.test/api/v1/desktop/catalog')
        assert.equal(init.headers['If-None-Match'], records.get(key).etag)
        return new Response(null, { status: 304 })
      })
    ).snapshot,
    snapshot,
  )
  const broken = structuredClone(snapshot)
  broken.revision = '2'
  broken.editions[0].works[0].downloads.qhd.width = 1
  const fallback = await load(() => response(broken))
  assert.ok(fallback.stale)
  assert.deepEqual(fallback.snapshot, snapshot)
  const empty = { schemaVersion: 1, revision: '2', editions: [] }
  await load(() => response(empty))
  assert.deepEqual((await load(() => response(snapshot))).snapshot, empty)
  records.get(key).body = 'bad'
  await assert.rejects(load(() => new Response(null, { status: 503 })))
  assert.deepEqual((await load(() => response(empty))).snapshot, empty)
  assert.throws(() => parseDesktop(JSON.stringify({ ...empty, schemaVersion: 2 })))
})
test('concurrent 304 and newer revisions cannot roll back a withdrawal', async (t) => {
  const { snapshot } = await stage(t)
  const { load } = setup()
  const empty = { schemaVersion: 1, revision: '2', editions: [] }
  await load(() => response(snapshot))
  const delayed = await load(async () => {
    await load(() => response(empty))
    return new Response(null, { status: 304 })
  })
  assert.deepEqual(delayed.snapshot, empty)
  await load(async () => {
    await load(() => response({ ...snapshot, revision: '3' }))
    return response({ ...empty, revision: '4' })
  })
  const offline = await load(() => new Response(null, { status: 503 }))
  assert.equal(offline.snapshot.revision, '4')
  assert.equal(offline.snapshot.editions.length, 0)
})
