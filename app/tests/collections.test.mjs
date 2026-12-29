import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

test('collection covers, related work and scoped discovery', async (t) => {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => server.close())
  const { snapshot } = await server.ssrLoadModule('/src/snapshot.ts')
  const { volumes } = snapshot.value
  const { searchVolumes: search } = await server.ssrLoadModule('/src/collections.ts')
  const searchVolumes = (term) => search(term, volumes)
  const { live } = await server.ssrLoadModule('/src/content/live.ts')
  assert.equal(volumes.length, live.releases.length)
  for (const v of volumes) {
    assert.ok(v.works.includes(v.cover))
    assert.ok(v.related.length && v.related.every((w) => !v.works.includes(w)))
    // Another volume may match all title words across its tags and palette.
    // Check discovery by identity and validate every hit against that volume.
    const matches = searchVolumes(v.cover.name)
    assert.ok(matches.includes(v))
    const words = v.cover.name.toLowerCase().split(/\s+/)
    const expected = volumes.filter((candidate) => {
      const fields = [
        candidate.name,
        ...candidate.themes,
        candidate.description,
        ...candidate.works.flatMap((w) => [w.name, ...w.tags, ...w.palette]),
      ].map((field) => field.toLowerCase())
      return words.every((word) => fields.some((field) => field.includes(word)))
    })
    assert.deepEqual(
      matches.map((match) => match.id),
      expected.map((match) => match.id),
    )
  }
  assert.deepEqual(
    searchVolumes('  BLUE frostfall ').map((v) => v.name),
    ['Nature'],
  )
  assert.deepEqual(searchVolumes('gothic frostfall'), [])
})

test('public discovery, Saved, legacy URLs and navigation use all release themes', async (t) => {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => server.close())
  const { publication, prepare } = await server.ssrLoadModule('/src/snapshot.ts')
  const { publicCatalog } = await server.ssrLoadModule('/src/content/publicCatalog.ts')
  const { default: entries } = await server.ssrLoadModule('/src/content/published.json')
  const {
    choices,
    blank,
    filterWorks,
    filterLibrary,
    findCollections,
    readFilters,
    writeFilters,
    sourceOrder,
  } = await server.ssrLoadModule('/src/moonlight/browse.ts')
  const { works, collections } = await server.ssrLoadModule('/src/moonlight/catalog.ts')
  const initial = publicCatalog(entries.filter((entry) => entry.release.number <= 11))
  publication.value = prepare(initial, 'static')
  await (await import('vue')).nextTick()
  const options = choices(works)
  assert.deepEqual(options.theme, [
    'Fantasy',
    'Fashion',
    'Mythology',
    'Nature',
    'Royalty',
    'Warriors',
  ])
  assert.deepEqual(readFilters({ theme: 'myth' }, options), { ...blank(), theme: 'Mythology' })
  const selected = (theme) => filterWorks(works, '', { ...blank(), theme })
  assert.equal(works.length, 24)
  assert.equal(selected('Celestial').length, 0)
  assert.deepEqual(sourceOrder({ name: 'gallery', params: {}, query: { theme: 'celestial' } }), [])
  assert.equal(readFilters({ theme: 'unknown' }, options, true).theme, '')
  assert.equal(readFilters({ theme: 'sci-fi' }, options, true).theme, 'Sci-Fi')
  assert.equal(selected('Fantasy').length, 20)
  const fashion = selected('Fashion')
  assert.equal(fashion.length, 8)
  for (const id of [10006, 10007, 10008, 10009])
    assert.deepEqual(fashion.find((w) => w.id === id).themes, ['Fashion'])
  const royal = selected('Royalty')
  assert.equal(royal.length, 4)
  assert.deepEqual(filterWorks(works, 'fantasy royalty', blank()), royal)
  assert.deepEqual(
    findCollections(collections, 'fantasy royalty').map((r) => r.id),
    ['silver-and-thorn'],
  )
  assert.deepEqual(
    sourceOrder({ name: 'gallery', params: {}, query: { theme: 'royalty' } }),
    royal.map((w) => w.id),
  )
  const saved = [royal[2], fashion[0], royal[1]]
  assert.deepEqual(filterLibrary(saved, '', { ...blank(), theme: 'Royalty' }), [royal[2], royal[1]])
  assert.deepEqual(
    choices([royal[0], { ...royal[0], theme: 'Scenery', themes: undefined }]).theme,
    ['Fantasy', 'Royalty', 'Scenery'],
  )
  const work = royal[0]
  const criteria = {
    ...blank(),
    theme: 'Royalty',
    hair: work.hair,
    light: work.light,
    palette: [work.palette[0]],
    sort: 'oldest',
  }
  assert.deepEqual(readFilters(writeFilters(criteria), options), criteria)
  assert.ok(filterWorks(works, '', criteria).includes(work))
  assert.equal(initial.releases.find((r) => r.id === 'in-the-round').theme, 'Celestial')
})
