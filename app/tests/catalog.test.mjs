import { resolve } from 'node:path'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { createPinia } from 'pinia'
import { createMemoryHistory } from 'vue-router'
import { live } from '../src/content/live.ts'
import { manifest } from '../src/content/manifest.ts'
import { buildCatalog } from '../src/catalog.ts'
import { results, defaults } from '../src/filters.ts'
import { validateAssets } from '../scripts/validateAssets.ts'

const ids = (items) => items.map((item) => item.id)

test('legacy IDs and slugs survive reordering, dates drive discovery', () => {
  const data = structuredClone(manifest)
  data.works.reverse()
  data.releases.reverse()
  data.home.featured.reverse()
  const catalog = buildCatalog(data)
  assert.deepEqual(
    [
      'moonveil',
      'crimson-rose',
      'verdant-crown',
      'foxfire',
      'solar-bloom',
      'frostfall',
      'red-eclipse',
      'astral-veil',
    ].map((slug, id) => catalog.byId.get(id)?.slug === slug),
    Array(8).fill(true),
  )
  assert.deepEqual(
    catalog.releases.map((r) => [r.id, r.slug]),
    [
      ['Celestial', 'celestial'],
      ['Gothic', 'gothic'],
      ['Nature', 'nature'],
      ['Myth', 'myth'],
    ],
  )
  assert.deepEqual(ids(catalog.latest), [4, 5, 6, 7])
  assert.equal(catalog.featured[0].id, 7)
  data.works.find((w) => w.id === 0).publishedAt = '2026-12-24'
  data.releases.find((r) => r.id === 'Nature').publishedAt = '2026-12-24'
  const updated = buildCatalog(data)
  assert.equal(updated.latest[0].id, 0)
  assert.equal(updated.releases[0].id, 'Nature')
  assert.equal(results(updated.artworks, 'All', defaults())[0].id, 0)
  assert.equal(results(updated.artworks, 'All', { ...defaults(), sort: 'Oldest' })[0].id, 1)
})

test('reject duplicate identities, invalid metadata and broken editorial links', () => {
  for (const mutate of [
    (d) => d.version++,
    (d) => (d.works[0].id = 1),
    (d) => (d.works[0].slug = 'foxfire'),
    (d) => (d.releases[0].id = 'Gothic'),
    (d) => (d.releases[0].slug = 'gothic'),
    (d) => d.releases[0].members.push(0),
    (d) => d.releases[0].members.push(999),
    (d) => (d.releases[0].cover = 1),
    (d) => d.releases[0].members.push(1),
    (d) => (d.releases[0].description = ' '),
    (d) => (d.works[0].portrait = '101% 30%'),
    (d) => (d.works[0].publishedAt = '2026-02-29'),
    (d) => (d.works[0].alt = ''),
    (d) => (d.works[0].characterId = ' '),
    (d) => (d.works[0].tags = []),
    (d) => (d.works[0].light = 'invalid'),
    (d) => (d.home.featured[0].release = 'Nature'),
    (d) => d.home.collections.push('missing'),
    (d) => delete d.works[0].variants.thumb,
    (d) => (d.works[0].variants.preview.url = './../art0.webp'),
    (d) => (d.works[0].variants.download.version = 0),
    (d) => (d.works[0].variants.download.format = 'png'),
    (d) => (d.works[0].variants.thumb.width = -1),
    (d) => (d.works[0].variants.preview.bytes = 0),
    (d) => (d.works[0].variants.preview.url = d.works[0].variants.thumb.url),
    (d) => (d.works[0].variants = d.works[1].variants),
  ]) {
    const data = structuredClone(manifest)
    mutate(data)
    assert.throws(() => buildCatalog(data), /Invalid catalog/, String(mutate))
  }
})

test('publication gate checks the live catalog for real bytes, dimensions and missing files', () => {
  validateAssets(live, 'public')
  for (const field of ['width', 'height', 'bytes']) {
    const data = structuredClone(live)
    for (const v of Object.values(data.works[0].variants)) v[field]++
    assert.throws(() => validateAssets(data, 'public'), /Invalid WebP/)
  }
  const data = structuredClone(live)
  data.works[0].variants.thumb.url = './missing.webp'
  assert.throws(() => validateAssets(data, 'public'), /ENOENT/)
})

test('two Gothic releases retain independent routes, search, filters and storage after renames', async (t) => {
  const server = await createServer({
    resolve: { alias: { './published.json': resolve('tests/empty.json') } },
    server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => server.close())
  const { manifest: data } = await server.ssrLoadModule('/src/content/manifest.ts')
  const first = data.releases.find((r) => r.id === 'Gothic')
  first.title = 'Crimson Court'
  data.works[1].title = 'Royal Bloom'
  const next = structuredClone(data.works[1])
  Object.assign(next, {
    id: 20,
    title: 'Night Watch',
    slug: 'night-watch',
    tags: ['midnight'],
    characterId: 'watcher',
  })
  for (const variant of Object.values(next.variants))
    variant.url = './night-' + variant.width + '.webp'
  data.works.push(next)
  data.releases.push({
    ...first,
    id: 'night-2',
    slug: 'gothic-ii',
    title: 'Night Court',
    description: 'Midnight portraits',
    number: 5,
    cover: 20,
    members: [20],
  })
  data.home.collections = ['night-2', 'Gothic']
  const { createGalleryRouter } = await server.ssrLoadModule('/src/router.ts')
  const { sourceOrder, findCollections, collectionLink } = await server.ssrLoadModule(
    '/src/moonlight/browse.ts',
  )
  const { collections, works, artOrder } = await server.ssrLoadModule('/src/moonlight/catalog.ts')
  const { snapshot } = await server.ssrLoadModule('/src/snapshot.ts')
  const { defineLibraryStore } = await server.ssrLoadModule('/src/stores/library.ts')
  const { featuredVolumes } = snapshot.value
  assert.deepEqual(ids(featuredVolumes), ['night-2', 'Gothic'])
  const values = new Map([
    ['ndv.saved', '[0,1,6]'],
    ['ndv.folders', '[{"id":"old","name":"Old","ids":[1,6]}]'],
    ['ndv.collections', '["Gothic","night-2"]'],
  ])
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, v) => values.set(key, v),
  }
  const library = defineLibraryStore(() => storage)(createPinia())
  t.after(() => library.$dispose())
  const history = createMemoryHistory()
  history.replace('/collections/gothic?art=crimson-rose')
  const router = createGalleryRouter(history)
  const current = () => router.currentRoute.value
  await router.push(history.location)
  assert.equal(current().name, 'preview')
  assert.equal(works.find((w) => w.slug === current().params.slug).name, 'Royal Bloom')
  assert.deepEqual(artOrder.value, [6, 1])

  await router.push('/collections/gothic')
  const volume = collections.find((c) => c.slug === current().params.slug)
  assert.equal(volume.title, 'Crimson Court')
  assert.deepEqual(volume.members, [1, 6])
  assert.deepEqual(sourceOrder(current()), [6, 1])
  assert.deepEqual(library.saved, [0, 1, 6])
  assert.deepEqual(library.folders[0].ids, [1, 6])
  assert.deepEqual(library.bookmarks, ['Gothic', 'night-2'])
  library.bookmark('night-2')
  assert.deepEqual(library.bookmarks, ['Gothic'])

  await router.push(collectionLink(collections.find((c) => c.id === 'night-2')))
  assert.equal(current().path, '/collections/gothic-ii')
  assert.deepEqual(sourceOrder(current()), [20])
  await router.push('/collections/gothic?q=midnight')
  assert.deepEqual(sourceOrder(current()), [])
  await router.push('/collections?q=gothic+court')
  assert.deepEqual(ids(findCollections(collections, current().query.q)), ['night-2', 'Gothic'])
  await router.push('/wallpapers?theme=gothic&hair=black&palette=red')
  assert.deepEqual(sourceOrder(current()), [6, 20, 1])
  await router.push('/wallpapers?theme=gothic&q=midnight')
  assert.deepEqual(sourceOrder(current()), [20])
})

test('ordered release themes are inherited once without mutating signed input', () => {
  const data = structuredClone(manifest)
  const release = data.releases[0]
  release.themes = [release.theme, 'Sci-Fi', 'Fashion']
  data.releases.push({
    ...release,
    id: 'shared',
    slug: 'shared',
    number: 99,
    themes: [release.theme, 'Fashion', 'Urban'],
  })
  const original = structuredClone(data)
  const catalog = buildCatalog(data)
  assert.deepEqual(data, original)
  for (const id of release.members)
    assert.deepEqual(catalog.byId.get(id).themes, [...release.themes, 'Urban'])
  for (const theme of ['Sci-Fi', 'Fashion', 'Urban'])
    assert.deepEqual(
      ids(results(catalog.artworks, theme, defaults())).sort(),
      [...release.members].sort(),
    )
  for (const values of [
    [],
    [release.theme, release.theme],
    ['Urban', release.theme],
    [release.theme, 'Myth'],
    ['Unknown'],
    null,
    'Fantasy',
  ]) {
    release.themes = values
    assert.throws(() => buildCatalog(data), /themes/)
  }
  delete release.themes
  data.works[0].themes = ['Urban']
  assert.throws(() => buildCatalog(data), /themes/)
})
