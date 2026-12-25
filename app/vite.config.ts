import { createHash } from 'node:crypto'
import { receipt } from './scripts/receipt.ts'
import editions from './src/content/published.json' with { type: 'json' }
import type { Edition } from './src/content/live.ts'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

import { validateAssets } from './scripts/validateAssets.ts'
import { live as manifest } from './src/content/live.ts'

export default defineConfig({
  base: './',
  define: {
    'import.meta.env.VITE_CATALOG_SOURCE': JSON.stringify(
      createHash('sha256')
        .update(process.env.NDV_DEV_API ?? 'same-origin')
        .digest('hex'),
    ),
  },
  server: process.env.NDV_DEV_API
    ? {
        watch: { usePolling: true, interval: 400 },
        proxy: {
          '^/media/v1/': process.env.NDV_DEV_API,
          '/health': process.env.NDV_DEV_API,
          '/api': process.env.NDV_DEV_API,
        },
      }
    : undefined,
  plugins: [
    vue(),
    {
      name: 'validate-catalog',
      apply: 'build',
      transformIndexHtml() {
        return [
          {
            tag: 'meta',
            attrs: { name: 'ndv-revision', content: process.env.GITHUB_SHA || 'local' },
            injectTo: 'head',
          },
        ]
      },
      buildStart() {
        this.emitFile({
          type: 'asset',
          fileName: 'revision.json',
          source: JSON.stringify({
            revision: process.env.GITHUB_SHA || 'local',
            releases: (editions as Edition[]).map((e) => receipt(e, 'public')),
          }),
        })
      },
      configResolved(config) {
        validateAssets(manifest, config.publicDir)
      },
    },
  ],
  build: {
    rollupOptions: { input: ['index.html', 'design-system/index.html', 'audit/index.html'] },
    license: { fileName: 'assets/licenses.md' },
  },
})
