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
