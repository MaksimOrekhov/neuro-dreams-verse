import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

test('collection covers, related work and scoped discovery', async (t) => {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => server.close())
  const { snapshot, prepare } = await server.ssrLoadModule('/src/snapshot.ts')
  const { volumes } = snapshot.value
  const { searchVolumes: search } = await server.ssrLoadModule('/src/collections.ts')
  const { manifest } = await server.ssrLoadModule('/src/content/manifest.ts')
  const fixed = prepare(manifest, 'static').volumes
  const searchVolumes = (term) => search(term, fixed)
  const { live } = await server.ssrLoadModule('/src/content/live.ts')
  assert.equal(volumes.length, live.releases.length)
  // A cover is not a unique search key. For example, another volume can
  // legitimately match “Crimson Rose” through a tag and a palette colour.
  // Check all results against source fields, independent of the search index.
  function expected(term) {
    const words = term.trim().toLowerCase().split(/\s+/)
    return volumes.filter((v) => {
      const fields = [
        v.title,
        v.theme,
        v.description,
        ...v.works.flatMap((w) => [w.title, ...w.tags, ...w.palette]),
      ]
      return words.every((word) => fields.some((field) => field.toLowerCase().includes(word)))
    })
  }
  for (const v of volumes) {
    assert.ok(v.works.includes(v.cover))
    assert.ok(v.related.length && v.related.every((w) => !v.works.includes(w)))
    const matches = search(v.cover.name, volumes)
    assert.ok(matches.includes(v))
    assert.deepEqual(matches, expected(v.cover.name))
  }
  for (const term of ['  BLUE frostfall ', 'gothic frostfall']) {
    assert.deepEqual(search(term, volumes), expected(term))
  }
  for (const v of fixed) {
    assert.deepEqual(
      searchVolumes(v.cover.name).map((match) => match.name),
      [v.name],
    )
  }
  assert.deepEqual(
    searchVolumes('  BLUE frostfall ').map((v) => v.name),
    ['Nature'],
  )
  assert.deepEqual(searchVolumes('gothic frostfall'), [])
})
