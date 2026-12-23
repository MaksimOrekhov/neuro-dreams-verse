import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { createSSRApp } from 'vue'
import { createPinia } from 'pinia'
import { createMemoryHistory } from 'vue-router'
import { renderToString } from 'vue/server-renderer'

test('Downloads renders rows, count and empty message from the same search results', async (t) => {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => server.close())
  globalThis.location = { hash: '', search: '' }
  const { default: App } = await server.ssrLoadModule('/src/App.vue')
  const { createGalleryRouter } = await server.ssrLoadModule('/src/router.ts')
  const history = [1, 2].map((time) => ({ id: 0, format: 'JPG', width: 285, height: 617, time }))
  const values = new Map([['ndv.requests', JSON.stringify(history)]])
  const localStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  }
  globalThis.window = { localStorage, addEventListener() {}, removeEventListener() {} }
  globalThis.history = {}
  t.after(() => {
    delete globalThis.window
    delete globalThis.history
    delete globalThis.location
  })
  for (const [query, expected] of [
    ['', 2],
    ['&q=moon&sort=invalid&hair=black', 2],
    ['&q=missing', 0],
  ]) {
    location.hash = '#/favorites?view=downloads&theme=gothic' + query
    const router = createGalleryRouter(createMemoryHistory())
    await router.push(location.hash.slice(1))
    const app = createSSRApp(App).use(createPinia()).use(router)
    const html = await renderToString(app)
    assert.match(html, /<h1[^>]*>Favorites<\/h1>/)
    assert.equal(html.match(/class="count"[^>]*>(\d+)/)?.[1], String(expected))
    assert.equal(html.match(/<time\b/g)?.length ?? 0, expected)
    assert.equal(html.includes('No matching requests.'), expected === 0)
  }
})
