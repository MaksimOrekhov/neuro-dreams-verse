import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'vite'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'

test('both size labels are visible before the image load event', async (t) => {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => server.close())
  const { default: Viewer } = await server.ssrLoadModule('/src/components/WallpaperPreview.vue')
  const { artworks } = await server.ssrLoadModule('/src/staticCatalog.ts')
  for (const item of artworks) {
    const data = await readFile(new URL('../public/' + item.variants.download.url, import.meta.url))
    assert.equal(data.toString('ascii', 12, 16), 'VP8 ')
    const width = data.readUInt16LE(26) & 16383
    const height = data.readUInt16LE(28) & 16383
    const html = await renderToString(h(Viewer, { item, items: artworks, saved: false }))
    assert.match(html, /Loading…/)
    assert.doesNotMatch(html, /class="[^"]*pending/)
    assert.ok(html.includes('· ' + width + ' × ' + height))
    assert.ok(
      html.includes(
        '>' +
          Math.round(Math.min(width, (height * 9) / 19.5)) +
          ' × ' +
          Math.round(Math.min(height, (width * 19.5) / 9)) +
          '<',
      ),
    )
  }
})
