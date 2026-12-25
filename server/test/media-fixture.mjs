import { disposable } from './disposable.mjs'
import { mkdtemp, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { createApplication } from '../src/application.ts'
import { LocalStorage } from '../src/media/local.ts'
import { mediaUrl } from '../src/media/url.ts'
import { syncMedia } from '../scripts/catalog/media.mts'
import { importCatalog } from '../scripts/catalog/import.mts'
import { live } from '../../app/src/content/live.ts'
import { publicRoot } from '../scripts/catalog/source.mts'
import assert from 'node:assert/strict'

export function fixture(fn, data = live, root = publicRoot, locale) {
  return disposable(async ({ pool, upgrade, runtime }) => {
    const media = await mkdtemp(resolve('node_modules/media-'))
    const store = new LocalStorage(media)
    let app
    const client = await pool.connect()
    const query = client.query.bind(client)
    const sync = (opts = {}) => syncMedia(query, store, { root, ...opts })
    async function stop() {
      await app?.close()
      app = undefined
    }
    async function start(path = media, port = 0) {
      await stop()
      app = await createApplication({ ...runtime, media: path }, () => {})
      await app.listen(port, '127.0.0.1')
      return app.getUrl()
    }
    async function file(work, role) {
      const {
        rows: [r],
      } = await query(
        'select sha256,version,bytes from published_media join asset_versions using(work_id,role,version) join media_files using(object_key) where work_id=$1 and role=$2',
        [work, role],
      )
      const key = r.sha256
      return {
        sha256: key,
        bytes: Number(r.bytes),
        url: mediaUrl(work, role, r.version, key),
        path: join(media, 'objects', key.slice(0, 2), key.slice(2, 4), key + '.webp'),
      }
    }
    const load = async (input, source = root) =>
      assert.equal(
        (await importCatalog(client, input, { apply: true, root: source })).canApply,
        true,
      )
    try {
      await upgrade(media)
      await load(data)
      await store.initialize()
      return await fn({
        pool,
        media,
        store,
        sync,
        query,
        file,
        start,
        stop,
        get: (token) => app.get(token),
        runtime,
        load,
        client,
      })
    } finally {
      client.release()
      await app?.close()
      await rm(media, { recursive: true, force: true, maxRetries: 4 })
    }
  }, locale)
}
