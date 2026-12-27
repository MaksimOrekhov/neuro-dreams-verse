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
        candidate.theme,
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
