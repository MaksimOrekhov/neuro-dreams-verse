import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { catalogChannels, desktopEnabled } from '../src/content/channels.ts'
import { publicCatalog } from '../src/content/publicCatalog.ts'
import { validateEditorial } from '../src/content/editorial.ts'
import { buildCatalog } from '../src/catalog.ts'
import history from '../src/content/published.json' with { type: 'json' }
import edition from '../fixtures/desktop/edition.json' with { type: 'json' }
import { useLibraryStorage } from '../src/storage.ts'

test('only an explicit Vite true enables Desktop', () => {
  assert.equal(desktopEnabled(), false)
  for (const value of [false, true, 'false', '1', 'TRUE', '', null])
    assert.equal(desktopEnabled(value), false)
  assert.equal(desktopEnabled('true'), true)
  assert.deepEqual(catalogChannels(history, [edition]).desktop, [])
  assert.deepEqual(catalogChannels(history, [], true).desktop, [])
})

test('legacy publications and Saved identifiers survive both projections', () => {
  const bytes = JSON.stringify(history)
  const baseline = buildCatalog(publicCatalog(history))
  const saved = [baseline.artworks[0].id, edition.works[0].id]
  const entries = new Map([['ndv.saved', JSON.stringify(saved)]])
  for (const enabled of [true, false]) {
    const channels = catalogChannels(history, [edition], enabled)
    assert.deepEqual(channels.desktop, enabled ? [edition] : [])
    assert.deepEqual(buildCatalog(channels.mobile), baseline)
    const state = useLibraryStorage(() => ({
      getItem: (key) => entries.get(key) ?? null,
      setItem: (key, value) => entries.set(key, value),
    }))
    assert.deepEqual(state.saved.value, saved)
    const collision = structuredClone(edition)
    collision.works[0].id =
      collision.release.cover =
      collision.release.members[0] =
        history[0].works[0].id
    assert.throws(() => catalogChannels(history, [collision], enabled), /work id/)
    collision.works[0].id = collision.release.cover = collision.release.members[0] = 1
    assert.throws(() => catalogChannels(history, [collision], enabled), /work id/)
  }
  assert.equal(JSON.stringify(history), bytes)
  assert.throws(() => validateEditorial([edition]))
  assert.throws(() => publicCatalog([...history, edition]))
  const mixed = structuredClone(history)
  mixed.at(-1).works[0].orientation = 'desktop'
  assert.throws(() => publicCatalog(mixed))
  const manifest = structuredClone(publicCatalog(history))
  assert.throws(() => buildCatalog({ ...manifest, orientation: 'desktop' }), /orientation/)
  manifest.works[0].orientation = 'desktop'
  assert.throws(() => buildCatalog(manifest), /orientation/)
})

test('Moonlight Deck, Gallery and search consume the same Mobile snapshot with either flag', async () => {
  for (const enabled of [false, true]) {
    const vite = await createServer({
      define: { 'import.meta.env.VITE_DESKTOP_WALLPAPERS': JSON.stringify(String(enabled)) },
      configFile: false,
      server: { middlewareMode: true, hmr: false, watch: null },
      optimizeDeps: { noDiscovery: true },
    })
    try {
      const { publication, prepare } = await vite.ssrLoadModule('/src/snapshot.ts')
      const { works, deck } = await vite.ssrLoadModule('/src/moonlight/catalog.ts')
      const { filterWorks, blank, choices } = await vite.ssrLoadModule('/src/moonlight/browse.ts')
      const ids = (a) => a.map((w) => w.id)
      function read(data) {
        publication.value = prepare(data, 'static')
        return {
          deck: ids(deck),
          gallery: ids(filterWorks(works, '', blank())),
          search: ids(filterWorks(works, history.at(-1).works[0].title, blank())),
        }
      }
      const base = read(publicCatalog(history))
      assert.ok(base.deck.length && base.gallery.length && base.search.length)
      const scenery = structuredClone(publicCatalog(history))
      const scene = scenery.works[0]
      delete scene.hair
      delete scene.characterId
      scene.content = 'scenery'
      read(scenery)
      const selected = works.filter((w) => w.id === scene.id)
      assert.deepEqual(choices(selected).hair, [])
      assert.deepEqual(ids(filterWorks(selected, scene.title, blank())), [scene.id])
      assert.deepEqual(filterWorks(selected, '', { ...blank(), hair: 'Black' }), [])
      read(publicCatalog(history))
      const channels = await vite.ssrLoadModule('/src/content/channels.ts')
      const projection = channels.catalogChannels(history, [edition])
      assert.equal(projection.desktop.length, Number(enabled))
      assert.deepEqual(read(projection.mobile), base)
      assert.deepEqual(filterWorks(works, edition.works[0].title, blank()), [])
    } finally {
      await vite.close()
    }
  }
})
