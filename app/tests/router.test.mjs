import test from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryHistory } from 'vue-router'
import { createServer } from 'vite'

test('gallery routing with the production records and memory history', async (t) => {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => server.close())
  const { createGalleryRouter, unavailable } = await server.ssrLoadModule('/src/router.ts')
  const { works } = await server.ssrLoadModule('/src/moonlight/catalog.ts')
  const { readFilters, choices, writeFilters } = await server.ssrLoadModule(
    '/src/moonlight/browse.ts',
  )
  const filter = (query) => readFilters(query, choices(works))

  async function setup(url) {
    const history = createMemoryHistory('/neuro-dreams-verse/#')
    history.replace(url)
    const router = createGalleryRouter(history)
    await router.push(history.location)
    return { router, route: () => router.currentRoute.value }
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
      const { route, router } = await setup(parent + '&art=crimson-rose')
      const selected = () => works.find((w) => w.slug === route().params.slug)
      assert.equal(selected().id, 1)
      assert.equal(route().name, 'preview')
      const criteria = filter(router.resolve(parent).query)
      assert.equal(criteria.theme, 'Gothic')
      assert.deepEqual(criteria.palette, ['Red'])
      await router.replace('/preview/' + works.find((w) => w.id === 6).slug)
      await travel(router, -1)
      assert.equal(route().fullPath, parent)
      assert.equal(selected(), undefined)
      assert.equal(route().query.q, 'rose')
      await travel(router, 1)
      assert.equal(selected().id, 6)
      await travel(router, -1)
      assert.equal(route().query.q, 'rose')
    },
  )

  await t.test(
    'folder scope survives filters and preview, switching tabs clears the query',
    async () => {
      const { route, router } = await setup('/favorites?view=legacy&q=moon')
      const change = writeFilters({ ...filter(route().query), theme: 'Celestial', hair: 'Silver' })
      await router.push({ path: route().path, query: { ...route().query, ...change } })
      await router.push('/preview/moonveil')
      await travel(router, -1)
      assert.equal(route().query.view, 'legacy')
      assert.equal(route().query.q, 'moon')
      assert.equal(filter(route().query).hair, 'Silver')
      await router.push({ name: 'saved', query: { view: 'recent' } })
      assert.equal(route().fullPath, '/saved?view=recent')
      await router.push({ name: 'saved', query: { view: 'downloads' } })
      await router.push({ name: 'saved' })
      assert.equal(route().fullPath, '/saved')
    },
  )

  await t.test(
    'legacy routes, invalid parameters and lazy transitions resolve consistently',
    async () => {
      const { route, router } = await setup('/')
      assert.equal(route().name, 'home')
      await router.push('/collections/gothic')
      assert.equal(route().name, 'collection')
      assert.equal(unavailable(route()), false)
      assert.equal(route().params.slug, 'gothic')
      assert.equal(router.resolve('/collections/gothic').href, '#/collections/gothic')
      await router.push('/collections/unknown')
      assert.equal(unavailable(route()), true)
      const bad = '/wallpapers?art=unknown&theme=unknown&sort=bad'
      const { route: missing } = await setup(bad)
      assert.equal(unavailable(missing()), true)
      const options = filter(router.resolve(bad).query)
      assert.equal(options.theme, '')
      assert.equal(options.sort, 'newest')
      await Promise.all(
        ['/favorites', '/home', '/wallpapers', '/collections/nature'].map((path) =>
          router.push(path),
        ),
      )
      assert.equal(route().params.slug, 'nature')
      assert.equal(unavailable(route()), false)
    },
  )
})
