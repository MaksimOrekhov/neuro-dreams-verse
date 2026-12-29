import { baseline, baselineRoot } from '../catalog-v1.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, writeFile, rename, unlink, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fixture } from '../media-fixture.mjs'
import { disposable } from '../disposable.mjs'
import { live } from '../../../app/src/content/live.ts'
import { buildCatalog } from '../../../app/src/catalog.ts'
import { buildVolumes } from '../../../app/src/collections.ts'
import { results, defaults } from '../../../app/src/filters.ts'
import { themes, validateManifest } from '../../../app/src/content/schema.ts'
import { createApplication } from '../../src/application.ts'
import { syncMedia } from '../../scripts/catalog/media.mts'
import { responses } from '../../src/catalog/contract.ts'
import { createRequire } from 'node:module'
const { MediaAvailability } = createRequire(import.meta.url)('../../src/media/media.module.ts')
import { LocalStorage } from '../../src/media/local.ts'
import { mediaUrl } from '../../src/media/url.ts'
import { errorSchema } from '../../src/http/errors.ts'
const apply = { apply: true }
const run = (name, fn, data, root) => test(name, () => fixture(fn, data, root))
const api = '/api/v1/'
async function failure(res, status) {
  assert.equal(res.status, status)
  assert.equal(res.headers.get('cache-control'), 'no-store')
  const error = errorSchema.parse(await res.json())
  assert.equal(error.requestId, res.headers.get('x-request-id'))
  assert.equal(error.code, { 400: 'INVALID_REQUEST', 404: 'NOT_FOUND', 503: 'UNAVAILABLE' }[status])
}
const condition = (tag) => ({ headers: { 'if-none-match': tag } })
test('no active publication gives unavailable before lookup', () =>
  disposable(async ({ runtime, upgrade }) => {
    await upgrade()
    const app = await createApplication(runtime, () => {})
    try {
      await app.listen(0, '127.0.0.1')
      await failure(await fetch((await app.getUrl()) + api + 'works/unknown'), 503)
    } finally {
      await app.close()
    }
  }))

function parity(data, expected) {
  validateManifest(data, 'api')
  assert.throws(() => validateManifest(data))
  assert.throws(() => validateManifest(expected, 'api'))
  const actual = buildCatalog(data, 'api')
  const before = buildCatalog(expected)
  assert.deepEqual(
    actual.latest.map((w) => w.id),
    before.latest.map((w) => w.id),
  )
  assert.deepEqual(
    results(actual.artworks, 'All', defaults()).map((w) => w.id),
    results(before.artworks, 'All', defaults()).map((w) => w.id),
  )
  assert.deepEqual(
    buildVolumes(actual).map((v) => v.related.map((w) => w.id)),
    buildVolumes(before).map((v) => v.related.map((w) => w.id)),
  )
  const normalized = structuredClone(data)
  for (const [index, w] of normalized.works.entries()) {
    for (const role of Object.keys(w.variants))
      w.variants[role].url = expected.works[index].variants[role].url
  }
  assert.deepEqual(normalized, expected)
  assert.deepEqual(buildCatalog(normalized), before)
  assert.deepEqual(buildVolumes(buildCatalog(normalized)), buildVolumes(before))
}

run(
  'full public round trip, all detail resources, hash slugs and cache validators',
  async ({ start, sync, query, store, load }) => {
    const base = (await start()) + api
    await failure(await fetch(base + 'catalog'), 503)
    await failure(await fetch(base + 'works/unknown'), 503)
    for (const path of [
      'works/Bad',
      'works/%E0%A4%A',
      'works/a--b',
      'releases/bad_slug',
      'catalog?token=hidden',
      'works/%6doonveil',
      'releases/a%2Fb',
    ])
      await failure(await fetch(base + path), 400)
    await sync(apply)
    const full = await fetch(base + 'catalog')
    assert.equal(full.status, 200)
    assert.match(full.headers.get('cache-control'), /no-cache/)
    const tag = full.headers.get('etag')
    const raw = await full.text()
    assert.doesNotMatch(
      raw,
      /object_key|public_key|storage_id|staging|ndv_runtime|prompt|seed|\.\.\/|\.\/media\/|localhost|Audit/i,
    )
    assert.ok(!raw.includes(await store.identity()))
    const dto = responses.catalog.parse(JSON.parse(raw))
    assert.equal(dto.revision, '1')
    parity(dto.catalog, live)
    assert.equal(dto.catalog.works[0].id, 0)
    assert.equal(dto.catalog.works.find((w) => w.id === 10001).title, 'Holly Archer')
    assert.equal(dto.catalog.releases.find((r) => r.slug === 'winter-watch').number, 5)
    const files = await query(
      'select work_id,role,version,sha256 from published_media join asset_versions using(work_id,role,version) join media_files using(object_key)',
    )
    for (const row of files.rows) {
      const v = dto.catalog.works.find((w) => w.id === Number(row.work_id)).variants[row.role]
      assert.equal(v.url, mediaUrl(Number(row.work_id), row.role, row.version, row.sha256))
    }
    const tags = new Set([tag])
    for (const key of ['work', 'release']) {
      for (const entry of dto.catalog[key + 's']) {
        const url = base + key + 's/' + entry.slug
        const res = await fetch(url, condition(tag))
        assert.equal(res.status, 200)
        assert.deepEqual(responses[key].parse(await res.json()), {
          schemaVersion: 1,
          revision: '1',
          [key]: entry,
        })
        const validator = res.headers.get('etag')
        assert.ok(!tags.has(validator))
        tags.add(validator)
        const cached = await fetch(url, condition('"other", W/' + validator))
        assert.equal(cached.status, 304)
        assert.equal(await cached.text(), '')
      }
      await failure(await fetch(base + key + 's/missing', condition('*')), 404)
    }
    await load(live)
    await sync(apply)
    const unchanged = await fetch(base + 'catalog', condition(tag))
    assert.equal(unchanged.status, 304)
    assert.equal(unchanged.headers.get('etag'), tag)
    assert.equal(await unchanged.text(), '')
  },
)

const repeated = structuredClone(baseline)
repeated.releases.push({
  ...repeated.releases[0],
  id: 'Case_Sensitive',
  slug: 'another-edition',
  themes: [repeated.releases[0].theme, 'Sci-Fi', 'Fashion'],
  number: 6,
  members: [4, 0],
})
repeated.works[0].variants.preview = { ...repeated.works[0].variants.download }
run(
  'parallel editions, repeated membership and shared objects preserve order',
  async ({ sync, start }) => {
    assert.equal((await sync(apply)).unique, 26)
    const base = (await start()) + api
    const { catalog } = await (await fetch(base + 'catalog')).json()
    parity(catalog, repeated)
    assert.deepEqual(
      (await (await fetch(base + 'releases/another-edition')).json()).release,
      repeated.releases.at(-1),
    )
  },
  repeated,
  baselineRoot,
)

run(
  'warm cache cannot hide missing or corrupt bytes or a wrong storage instance',
  async ({ start, file, media, sync }) => {
    await sync(apply)
    const url = (await start()) + api + 'catalog'
    const tag = (await fetch(url)).headers.get('etag')
    const check = async () => failure(await fetch(url, condition(tag)), 503)
    for (const role of ['thumb', 'preview', 'download']) {
      const { path } = await file(10001, role)
      const data = await readFile(path)
      await unlink(path)
      await check()
      await writeFile(path, Buffer.alloc(data.length))
      await check()
      await writeFile(path, data)
      assert.equal((await fetch(url, condition(tag))).status, 304)
    }
    const marker = join(media, '.ndv-media')
    const bytes = await readFile(marker)
    await rename(marker, marker + '.bak')
    await check()
    await writeFile(marker, 'broken')
    await check()
    await writeFile(marker, bytes)
    assert.equal((await fetch(url, condition(tag))).status, 304)
    const other = join(media, 'other')
    await mkdir(other)
    await new LocalStorage(other).initialize()
    await writeFile(marker, await readFile(join(other, '.ndv-media')))
    await check()
    await writeFile(marker, bytes)
    assert.equal((await fetch(url, condition(tag))).status, 304)
    await unlink(join(other, '.ndv-media'))
    await failure(await fetch((await start(other)) + api + 'catalog'), 503)
    await new LocalStorage(other).initialize()
    await failure(await fetch((await start(other)) + api + 'works/moonveil', condition('*')), 503)
    assert.equal((await fetch((await start()) + api + 'catalog', condition(tag))).status, 304)
  },
)
const edits = {
  title: "update works set title='Not public' where id=0",
  tags: "update work_tags set tag='changed' where work_id=0",
  palette: "update work_palette set tone='changed' where work_id=0 and position=0",
  focus: 'update works set landscape_x=99 where id=0',
  members: 'delete from home_featured where work_id=4;delete from release_members where work_id=4',
  order: 'update release_members set position=10 where work_id=0',
  featured: 'update home_featured set position=42 where work_id=0',
  reference:
    "insert into asset_versions(work_id,role,version,object_key) select 0,'thumb',2,object_key from asset_versions where work_id=0 and role='preview'",
  revision: 'update catalog_revisions set active=false',
  publication: 'delete from published_media where work_id=0',
  binding: 'delete from media_binding',
  storage: 'update media_binding set storage_id=gen_random_uuid()',
}
for (const [field, sql] of Object.entries(edits))
  run(
    'committed drift revokes the warm projection: ' + field,
    async ({ sync, start, query, get }) => {
      await sync(apply)
      const base = (await start()) + api
      const tag = (await fetch(base + 'catalog')).headers.get('etag')
      assert.ok(tag)
      const verifier = get(MediaAvailability)
      const check = verifier.verify.bind(verifier)
      verifier.verify = async (...args) => {
        await check(...args)
        await query(sql)
      }
      await failure(await fetch(base + 'catalog', condition(tag)), 503)
      assert.equal((await query('select * from catalog_publication')).rowCount, 0)
      await failure(await fetch(base + 'works/moonveil', condition('*')), 503)
    },
  )

run(
  'rollback, actual connection loss, recovery and parallel reads',
  async ({ start, sync, runtime, query }) => {
    await sync(apply)
    const url = (await start()) + api + 'catalog'
    const first = await fetch(url)
    const tag = first.headers.get('etag')
    const json = await first.text()
    await query("begin;update works set title='Hidden' where id=0")
    assert.equal((await fetch(url)).status, 200)
    await query('rollback')
    assert.equal((await fetch(url, condition(tag))).status, 304)
    const role = runtime.database.user
    assert.match(role, /^fixture_[a-f0-9]+_runtime$/)
    const priv = await query(
      "select has_table_privilege($1,'catalog_publication','insert,update,delete,truncate') as writes,has_table_privilege($1,'catalog_imports','select') as receipts",
      [role],
    )
    assert.deepEqual(priv.rows, [{ writes: false, receipts: false }])
    await query('alter role ' + role + ' nologin')
    try {
      const sessions = await query(
        'select pg_terminate_backend(pid) from pg_stat_activity where datname=current_database() and usename=$1',
        [role],
      )
      assert.ok(sessions.rowCount)
      await failure(await fetch(url, condition(tag)), 503)
    } finally {
      await query('alter role ' + role + ' login')
    }
    const parallel = await Promise.all(
      Array.from({ length: 25 }, async () => (await fetch(url)).text()),
    )
    assert.ok(parallel.every((body) => body === json))
  },
)

run(
  'publication changes during verification cannot mix data or validate an old tag',
  async ({ get, start, load, sync, query, store }) => {
    await sync(apply)
    const base = (await start()) + api
    const resources = ['catalog', 'works/moonveil', 'releases/winter-watch']
    const tags = await Promise.all(
      resources.map(async (path) => (await fetch(base + path)).headers.get('etag')),
    )
    const next = structuredClone(live)
    next.works[0].title = 'Revised Moonveil'
    const verifier = get(MediaAvailability)
    const check = verifier.verify.bind(verifier)
    verifier.verify = async (...args) => {
      await check(...args)
      verifier.verify = check
      await load(next)
      await sync(apply)
    }
    await failure(await fetch(base + 'catalog', condition(tags[0])), 503)
    for (const [i, path] of resources.entries()) {
      const response = await fetch(base + path, condition(tags[i]))
      assert.equal(response.status, 200)
      assert.notEqual(response.headers.get('etag'), tags[i])
      const body = await response.json()
      assert.equal(body.revision, '2')
      if (path === 'catalog') parity(body.catalog, next)
    }
    next.works[0].title = 'Third'
    await load(next)
    await failure(await fetch(base + 'releases/unknown'), 503)
    await assert.rejects(
      syncMedia(
        async (sql, params) => {
          if (sql.includes('insert into catalog_publication')) throw Error('interruption')
          return query(sql, params)
        },
        store,
        apply,
      ),
      /interruption/,
    )
    assert.equal((await query('select revision_id from media_binding')).rows[0].revision_id, '2')
    const restarted = (await start()) + api
    await failure(await fetch(restarted + 'catalog', condition('*')), 503)
    await sync(apply)
    const response = await fetch(restarted + 'catalog')
    assert.equal((await response.json()).revision, '3')
  },
)

run(
  'parallel cold reads share encoded bytes while preserving the strong validator',
  async ({ start, sync, get }) => {
    await sync(apply)
    const endpoint = (await start()) + api + 'catalog'
    const { CatalogService, etag } = createRequire(import.meta.url)('../../src/catalog/service.ts')
    const service = get(CatalogService)
    const { json, tag } = await service.get('catalog', '')
    assert.ok(Buffer.isBuffer(json))
    const expected = Buffer.from(JSON.stringify(JSON.parse(json.toString())))
    assert.equal(tag, etag('catalog', expected.toString()))
    await Promise.all(
      Array.from({ length: 50 }, async () => {
        const response = await fetch(endpoint)
        assert.equal(response.status, 200)
        assert.equal(response.headers.get('etag'), tag)
        assert.ok(expected.equals(Buffer.from(await response.arrayBuffer())))
      }),
    )
    assert.equal((await service.get('catalog', '')).json, json)
    assert.equal((await fetch(endpoint, condition(tag))).status, 304)
  },
)

test('release DTO agrees with the Mobile vocabulary and preserves order', () => {
  const release = {
    id: 'r',
    slug: 'r',
    title: 'Release',
    number: 1,
    description: 'Test',
    publishedAt: '2026-01-01',
    swatches: ['#aaaabb'],
    cover: 1,
    members: [1],
  }
  const parse = (theme, values) =>
    responses.release.safeParse({
      schemaVersion: 1,
      revision: '1',
      release: { ...release, theme, ...(values && { themes: values }) },
    })
  for (const theme of themes) {
    const values = [theme, ...themes.filter((x) => x !== theme)]
    assert.deepEqual(parse(theme, values).data.release.themes, values)
  }
  assert.ok(parse('Myth').success)
  for (const values of [
    [],
    ['Fashion', 'Fantasy'],
    ['Fantasy', 'Fantasy'],
    ['Fantasy', 'Unknown'],
    ['Fantasy', 'Myth'],
  ])
    assert.equal(parse('Fantasy', values).success, false)
})
