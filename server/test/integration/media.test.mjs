import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { copyFile, readFile, writeFile, mkdir, readdir, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fixture } from '../media-fixture.mjs'
import { info } from '../storage-contract.mjs'
import { baseline, baselineRoot } from '../catalog-v1.mjs'
import { publicRoot } from '../../scripts/catalog/source.mts'
import { cleanup, syncMedia } from '../../scripts/catalog/media.mts'
import { mediaUrl } from '../../src/media/url.ts'

const apply = { apply: true, root: baselineRoot }
const run = (name, fn) => test(name, () => fixture(fn, baseline, baselineRoot))
async function copySource(media) {
  const root = join(media, 'source')
  for (const w of baseline.works)
    for (const v of Object.values(w.variants)) {
      await mkdir(dirname(join(root, v.url)), { recursive: true })
      await copyFile(join(publicRoot, v.url), join(root, v.url))
    }
  return root
}
run(
  'source receipt alone is insufficient, read-only plans and restart',
  async ({ media, sync, file, start, query }) => {
    const initial = await readdir(media)
    const plan = await sync()
    assert.equal(plan.ready, false)
    assert.equal(plan.missing, 27)
    assert.equal((await sync({ verify: true })).ready, false)
    assert.deepEqual(await readdir(media), initial)
    await assert.rejects(sync({ ...apply, expect: '0'.repeat(64) }))
    assert.deepEqual(await readdir(media), initial)
    const first = await sync({ ...apply, expect: plan.token })
    assert.deepEqual([first.works, first.releases, first.unique, first.created], [9, 5, 27, 27])
    assert.ok((await sync({ verify: true })).ready)
    assert.equal((await sync(apply)).created, 0)
    assert.equal((await query('select * from published_media')).rowCount, 27)
    for (const id of [0, 10001])
      for (const role of ['thumb', 'preview', 'download']) await file(id, role)
    const base = await start()
    const f = await file(10001, 'download')
    const response = await fetch(base + f.url)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'image/webp')
    assert.equal(Number(response.headers.get('content-length')), f.bytes)
    assert.match(response.headers.get('cache-control'), /immutable/)
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
    const tag = response.headers.get('etag')
    assert.equal(tag, '"' + f.sha256 + '"')
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), await readFile(f.path))
    const head = await fetch(base + f.url, { method: 'HEAD' })
    assert.equal(head.status, 200)
    assert.equal(head.headers.get('etag'), tag)
    assert.equal(Number(head.headers.get('content-length')), f.bytes)
    assert.equal((await head.arrayBuffer()).byteLength, 0)
    const headers = { 'If-None-Match': '"other", W/' + tag }
    for (const method of ['GET', 'HEAD'])
      assert.equal((await fetch(base + f.url, { method, headers })).status, 304)
    for (const path of [
      '',
      'staging',
      'objects/' + f.sha256 + '.webp',
      '%252e%252e%252f',
      'C:%5Csecret',
      '%5C%5Chost%5C',
      '..%2f.env',
      '.%2fconfig',
      f.url.split('/').pop().replace('10001', '%310001'),
      '10001-download-2-' + f.sha256 + '.webp',
    ]) {
      const res = await fetch(base + '/media/v1/' + path)
      assert.equal(res.status, 404)
      assert.equal((await res.json()).code, 'NOT_FOUND')
    }
    const abort = new AbortController()
    const partial = await fetch(base + f.url, { signal: abort.signal })
    await partial.body.getReader().read()
    abort.abort()
    const next = await start()
    assert.equal((await fetch(next + f.url, { method: 'HEAD' })).status, 200)
    for (const length of [f.bytes, 1]) {
      await writeFile(f.path, Buffer.alloc(length))
      for (const method of ['GET', 'HEAD'])
        assert.equal((await fetch(next + f.url, { method, headers })).status, 404)
      for (const opts of [{}, apply, { verify: true }]) await assert.rejects(sync(opts))
    }
    await unlink(f.path)
    assert.equal((await fetch(next + f.url, { headers })).status, 404)
    assert.equal((await sync(apply)).created, 1)
    assert.equal((await fetch(next + f.url, { headers })).status, 304)
  },
)
run(
  'new version switches only after publication, shares bytes, keeps old file',
  async ({ sync, file, start, load, media, query, store }) => {
    await sync(apply)
    const base = await start()
    const old = await file(0, 'preview')
    const thumb = await file(0, 'thumb')
    const root = await copySource(media)
    const changed = structuredClone(baseline)
    changed.works[0].variants.preview = {
      ...changed.works[0].variants.thumb,
      url: './changed.webp',
      version: 2,
    }
    const path = join(root, 'changed.webp')
    await copyFile(thumb.path, path)
    await load(changed, root)
    const url = mediaUrl(0, 'preview', 2, thumb.sha256)
    const status = async (link) => (await fetch(base + link, { method: 'HEAD' })).status
    assert.equal(await status(old.url), 200)
    assert.equal(await status(url), 404)
    const checks = store.verify.bind(store)
    let swaps = 0
    store.verify = async (f) => {
      await checks(f)
      if (!swaps++) await writeFile(path, Buffer.alloc(thumb.bytes))
    }
    await assert.rejects(sync({ root, apply: true }))
    await assert.rejects(sync({ root }))
    assert.equal(await status(old.url), 200)
    await copyFile(thumb.path, path)
    const plan = await sync({ root, apply: true })
    assert.equal(plan.unique, 26)
    assert.equal(plan.created, 0)
    assert.equal(await status(old.url), 404)
    const res = await fetch(base + url, { headers: { 'if-none-match': '"' + old.sha256 + '"' } })
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('etag'), '"' + thumb.sha256 + '"')
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), await readFile(thumb.path))
    await store.verify(old)
    assert.equal((await query('select * from asset_versions')).rowCount, 28)
  },
)
run(
  'rollback after links, revision race and replay without duplicate objects',
  async ({ store, sync, query, load }) => {
    const real = store.stage.bind(store)
    let once = true
    store.stage = async (...args) => {
      const staged = await real(...args)
      if (once) {
        once = false
        const next = structuredClone(baseline)
        next.works[0].title = 'Revised title'
        await load(next)
      }
      return staged
    }
    await assert.rejects(sync(apply), /revision/)
    assert.equal((await query('select * from published_media')).rowCount, 0)
    await assert.rejects(
      syncMedia(
        async (sql, params) => {
          if (sql.startsWith('insert into published_media')) throw Error('injected')
          return query(sql, params)
        },
        store,
        apply,
      ),
      /injected/,
    )
    assert.equal((await query('select * from published_media')).rowCount, 0)
    assert.equal((await sync(apply)).created, 0)
  },
)
run('two sessions synchronize the same objects', async ({ pool, store, sync }) => {
  const other = await pool.connect()
  try {
    const results = await Promise.all([
      sync(apply),
      syncMedia(other.query.bind(other), store, apply),
    ])
    assert.equal(results[0].created + results[1].created, 27)
    assert.ok(results.every((r) => r.ready))
  } finally {
    other.release()
  }
})
run(
  'cleanup retains all references, waits for writers, rejects a stale plan and removes only aged orphans',
  async ({ query, pool, store, sync, file }) => {
    await sync(apply)
    const bytes = Buffer.from('fixture')
    const orphan = info(bytes)
    await (await store.stage(orphan, Readable.from([bytes]))).commit()
    const staged = await store.stage(orphan, Readable.from([bytes]))
    const now = Date.now
    assert.equal((await cleanup(query, store)).candidates, 0)
    try {
      Date.now = () => now() + 48 * 3600000
      const plan = await cleanup(query, store)
      assert.equal(plan.candidates, 2)
      await staged.abort()
      await assert.rejects(cleanup(query, store, { apply: true, expect: plan.token }), /stale/)
      const { token } = await cleanup(query, store)
      const writer = await pool.connect()
      try {
        await writer.query('select pg_advisory_lock_shared(25003)')
        const pending = cleanup(query, store, { apply: true, expect: token })
        await new Promise((resolve) => setTimeout(resolve, 80))
        await store.verify(orphan)
        await writer.query('select pg_advisory_unlock_shared(25003)')
        assert.equal((await pending).removed, 1)
      } finally {
        writer.release(true)
      }
      await store.verify(await file(0, 'preview'))
      assert.equal(await store.stat(orphan.sha256), undefined)
    } finally {
      Date.now = now
    }
  },
)
