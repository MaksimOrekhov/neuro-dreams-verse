import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { disposable } from '../disposable.mjs'
import { createApplication } from '../../src/application.ts'
import { publishDesktop } from '../../scripts/desktop-db.mjs'

const root = new URL('../../../app/fixtures/desktop/', import.meta.url)

test('Desktop transaction, idempotency, recovery, conditional API and withdrawal', () =>
  disposable(async ({ pool, upgrade, runtime }) => {
    await upgrade()
    await upgrade()
    const app = await createApplication(runtime, () => {})
    const client = await pool.connect()
    try {
      await app.listen(0, '127.0.0.1')
      const base = (await app.getUrl()) + '/api/v1/desktop/'
      const get = (path = 'catalog', tag) =>
        fetch(base + path, { headers: tag ? { 'if-none-match': tag } : {} })
      assert.equal((await get()).status, 404)
      const edition = JSON.parse(await readFile(new URL('edition.json', root), 'utf8'))
      const assets = new Map()
      for (const w of edition.works) {
        for (const f of [w.thumb, w.preview, ...Object.values(w.downloads)]) {
          const data = await readFile(new URL(f.path, root))
          f.path = 'media/' + f.sha256 + '.' + f.format
          assets.set(f.path, data)
        }
      }
      const snapshot = { schemaVersion: 1, revision: '1', editions: [edition] }
      const read = (f) => assets.get(f.path)
      const publish = (s = snapshot, reader = read) => publishDesktop(client, s, reader)
      assert.equal((await publish()).retry, false)
      const first = await get()
      const etag = first.headers.get('etag')
      assert.ok(etag)
      assert.deepEqual(await first.json(), snapshot)
      assert.equal((await publish()).retry, true)
      assert.equal((await get('catalog', etag)).status, 304)
      assert.equal((await client.query('select * from desktop_media')).rowCount, 9)
      assert.equal((await client.query('select * from desktop_identities')).rowCount, 3)
      for (const [path, data] of assets) {
        const res = await get(path)
        assert.equal(res.status, 200)
        assert.deepEqual(Buffer.from(await res.arrayBuffer()), data)
        assert.equal((await get(path, res.headers.get('etag'))).status, 304)
      }
      await assert.rejects(publish({ ...snapshot, editions: [] }), /Conflicting/)
      const later = { ...snapshot, revision: '2' }
      const uhd = edition.works[0].downloads.uhd
      await assert.rejects(
        publish(later, (f) => (f.sha256 === uhd.sha256 ? Buffer.alloc(f.bytes) : read(f))),
        /integrity/,
      )
      assert.equal((await get('catalog', etag)).status, 304)
      await assert.rejects(
        client.query("update desktop_media set bytes='bad' where sha256=$1", [uhd.sha256]),
        { code: '23514' },
      )
      assert.equal((await get('catalog', etag)).status, 304)
      await client.query('delete from desktop_media where sha256=$1', [uhd.sha256])
      assert.equal((await get('catalog', etag)).status, 503)
      await publish()
      assert.deepEqual(Buffer.from(await (await get(uhd.path)).arrayBuffer()), read(uhd))
      const [character, scenery] = edition.works
      const withdrawal = {
        ...later,
        editions: [
          {
            ...edition,
            works: [scenery],
            release: { ...edition.release, members: [scenery.id], cover: scenery.id },
          },
        ],
      }
      await publish(withdrawal)
      assert.deepEqual(await (await get('catalog', etag)).json(), withdrawal)
      assert.equal((await get(uhd.path)).status, 404)
      await assert.rejects(publish(), /Stale/)
      const empty = { ...snapshot, revision: '3', editions: [] }
      await publish(empty)
      assert.deepEqual(await (await get()).json(), empty)
      assert.equal((await client.query('select * from desktop_media')).rowCount, 0)
      await assert.rejects(
        client.query("insert into catalog_identities(kind,public_id,slug) values ('works',$1,$2)", [
          character.id,
          character.slug,
        ]),
        { code: '23505' },
      )
      const unsafe = structuredClone(snapshot)
      unsafe.editions[0].release.title = 'Private prompt'
      await assert.rejects(publish(unsafe), /Unsafe public text/)
      const conflict = structuredClone(snapshot)
      conflict.revision = '4'
      conflict.editions[0].works[0].slug = 'different'
      await assert.rejects(publish(conflict), /identity changed/)
      const moved = structuredClone(snapshot)
      moved.revision = '4'
      moved.editions[0].release.id = 'other-owner'
      moved.editions[0].release.slug = 'other-owner'
      await assert.rejects(publish(moved), /identity changed/)
      assert.deepEqual(await (await get()).json(), empty)
      await client.query(
        "insert into catalog_identities(kind,public_id,slug) values ('works','98001','mobile-reserved')",
      )
      await assert.rejects(
        client.query(
          "insert into desktop_identities(kind,public_id,slug,owner) values ('works','98001','another','desktop-test')",
        ),
        { code: '23505' },
      )
    } finally {
      client.release()
      await app.close()
    }
  }))
