import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { disposable } from '../disposable.mjs'
import { migrations } from '../../src/db/plan.ts'
import { createApplication } from '../../src/application.ts'
import { baseline, baselineRoot } from '../catalog-v1.mjs'
import { inspect, streamSource, publicRoot } from '../../scripts/catalog/source.mts'
import { plan } from '../../scripts/catalog/plan.mts'
import { write } from '../../scripts/catalog/write.mts'
import { order, fingerprint } from '../../scripts/catalog/snapshot.mts'
import { syncMedia, initialize } from '../../scripts/catalog/media.mts'
import { LocalStorage } from '../../src/media/local.ts'
import { mediaUrl } from '../../src/media/url.ts'

for (const version of [4, 5, 6, 7, 8])
  test(
    'upgrade from ' +
      (version === 8
        ? 'NDV-032'
        : version === 4
          ? 'NDV-028'
          : version === 5
            ? 'unbound NDV-029'
            : version === 7
              ? 'NDV-031'
              : 'bound NDV-029') +
      ' preserves rows and requires verification',
    () =>
      disposable(async ({ pool, upgrade, runtime }) => {
        const media = await mkdtemp(resolve('node_modules/legacy-'))
        const store = new LocalStorage(media)
        const client = await pool.connect()
        const query = client.query.bind(client)
        let app
        try {
          await query(
            'create table ndv_migrations(version integer primary key,hash text not null,applied_at timestamptz not null default now())',
          )
          for (const [i, m] of migrations.slice(0, version).entries()) {
            for (const stmt of m.sql) await query(stmt)
            await query('insert into ndv_migrations(version,hash) values($1,$2)', [i + 1, m.hash])
          }
          if (version === 8) await query('insert into users default values')
          const source = await inspect(baseline, baselineRoot)
          const { data, digest } = source
          const layout = order(data)
          await query("begin; set local timezone='UTC'")
          const change = await plan(query, source)
          await write(query, change, data)
          await query('insert into catalog_revisions(active,latest_count) values(true,$1)', [
            data.home.latestCount,
          ])
          const { state } = await fingerprint(query)
          await query(
            `insert into catalog_imports(revision_id,source_version,digest,state_hash,work_order,release_order,result,changes,media_status)
 values(1,1,$1,$2,$3,$4,'applied',1,'source_verified')`,
            [digest, state, layout.work_order, layout.release_order],
          )
          if (version >= 5)
            await query(
              'insert into published_media select work_id,role,version,1 from asset_versions',
            )
          if (version >= 6) {
            await store.initialize()
            await query('insert into media_binding(storage_id,revision_id) values($1,1)', [
              await store.identity(),
            ])
          }
          await query('commit')
          const f = source.media.get(data.works[0].variants.thumb.url)
          const url = mediaUrl(0, 'thumb', f.version, f.sha256)
          if (version >= 5) await (await store.stage(f, streamSource(publicRoot, f))).commit()
          await assert.rejects(upgrade(media + '/missing'))
          if (version < 7)
            assert.equal(
              (await query("select to_regclass('catalog_publication') as name")).rows[0].name,
              null,
            )
          if (version < 8)
            assert.equal((await query("select to_regclass('sessions') as name")).rows[0].name, null)
          assert.equal((await query("select to_regclass('libraries') as name")).rows[0].name, null)
          await Promise.all([upgrade(media), upgrade(media)])
          await upgrade(media)
          if (version === 8) assert.equal((await query('select id from users')).rowCount, 1)
          assert.equal(
            (await query('select * from published_media')).rowCount,
            version >= 5 ? 27 : 0,
          )
          assert.equal((await query('select * from media_binding')).rowCount, version >= 6 ? 1 : 0)
          const grants = await query(
            "select has_table_privilege($1,'media_binding','INSERT,UPDATE,DELETE') as mutating",
            [runtime.database.user],
          )
          assert.equal(grants.rows[0].mutating, false)
          app = await createApplication({ ...runtime, media }, () => {})
          await app.listen(0, '127.0.0.1')
          const head = async () =>
            (
              await fetch((await app.getUrl()) + url, {
                method: 'HEAD',
                headers: { 'if-none-match': '*' },
              })
            ).status
          assert.equal(await head(), version >= 6 ? 304 : version >= 5 ? 503 : 404)
          if (version >= 6)
            assert.equal((await fetch((await app.getUrl()) + '/api/v1/catalog')).status, 503)
          if (version === 5) await assert.rejects(initialize(query, store), /adoption_required/)
          await initialize(query, store, true)
          assert.equal((await syncMedia(query, store, { verify: true })).ready, false)
          assert.equal(await head(), version >= 6 ? 304 : version >= 5 ? 503 : 404)
          const result = await syncMedia(query, store, { apply: true, root: baselineRoot })
          assert.equal(result.created, version >= 5 ? 26 : 27)
          assert.equal(await head(), 304)
          assert.equal((await fetch((await app.getUrl()) + '/api/v1/catalog')).status, 200)
          assert.equal(
            (await query('select state_hash from catalog_imports')).rows[0].state_hash,
            state,
          )
        } finally {
          await app?.close()
          client.release(true)
          await rm(media, { recursive: true, force: true, maxRetries: 4 })
        }
      }),
  )
