import test from 'node:test'
import assert from 'node:assert/strict'
import { createSSRApp } from 'vue'
import { createMemoryHistory } from 'vue-router'
import { createServer } from 'vite'

test('gallery routing with the production records and memory history', async (t) => {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => server.close())
  globalThis.location = { search: '' }
  const { createGalleryRouter } = await server.ssrLoadModule('/src/router.ts')
  const { useNavigation } = await server.ssrLoadModule('/src/navigation.ts')
  const { artworks } = await server.ssrLoadModule('/src/staticCatalog.ts')
  globalThis.window = { scrollY: 200, history: { replaceState() {} } }
  globalThis.document = { activeElement: null }
  t.after(() => {
    delete globalThis.location
    delete globalThis.window
    delete globalThis.document
  })

  async function setup(url) {
    const history = createMemoryHistory('/neuro-dreams-verse/#')
    history.replace(url)
    const router = createGalleryRouter(history)
    const app = createSSRApp({}).use(router)
    await router.push(history.location)
    const nav = app.runWithContext(useNavigation)
    return { router, nav }
  }

  function travel(router, direction) {
    return new Promise((resolve) => {
      const stop = router.afterEach(() => {
        stop()
        resolve()
      })
      router.go(direction)
    })
  }

  await t.test(
    'legacy preview has one parent, replace cycles, Back and Forward retain filters',
    async () => {
      const parent = '/wallpapers?theme=gothic&palette=red&q=rose'
      const { nav, router } = await setup(parent + '&art=crimson-rose')
      assert.equal(nav.selected.value.id, 1)
      assert.equal(nav.filter.value, 'Gothic')
      assert.deepEqual(nav.criteria.value.palette, ['Red'])
      await nav.open(artworks[6])
      await travel(router, -1)
      assert.equal(router.currentRoute.value.fullPath, parent)
      assert.equal(nav.selected.value, undefined)
      await travel(router, 1)
      assert.equal(nav.selected.value.id, 6)
      assert.equal(nav.query.value, 'rose')
    },
  )

  await t.test(
    'folder scope survives filters and preview, switching tabs clears the query',
    async () => {
      const { nav, router } = await setup('/favorites?view=legacy&q=moon')
      await nav.apply('Celestial', { ...nav.criteria.value, hair: 'Silver' })
      await nav.open(artworks[0])
      await travel(router, -1)
      assert.equal(nav.scope.value, 'legacy')
      assert.equal(nav.query.value, 'moon')
      assert.equal(nav.criteria.value.hair, 'Silver')
      await nav.switchScope('recent')
      assert.equal(router.currentRoute.value.fullPath, '/favorites?view=recent')
      await nav.switchScope('downloads')
      await nav.switchScope('')
      assert.equal(router.currentRoute.value.fullPath, '/favorites')
    },
  )

  await t.test(
    'legacy routes, invalid parameters and lazy transitions resolve consistently',
    async () => {
      const { nav, router } = await setup('/')
      assert.equal(nav.page.value, 'Home')
      await nav.navigate('Collections', 'Gothic')
      assert.equal(nav.page.value, 'Collections')
      assert.equal(nav.collection.value, 'Gothic')
      assert.equal(router.resolve('/collections/gothic').href, '#/collections/gothic')
      await router.push('/collections/unknown')
      assert.equal(nav.collection.value, '')
      await router.push('/wallpapers?art=unknown&theme=unknown&sort=bad')
      assert.equal(nav.selected.value, undefined)
      assert.equal(nav.filter.value, 'All')
      assert.equal(nav.criteria.value.sort, 'Newest')
      await Promise.all(
        ['/favorites', '/home', '/wallpapers', '/collections/nature'].map((path) =>
          router.push(path),
        ),
      )
      assert.equal(nav.collection.value, 'Nature')
    },
  )
})
