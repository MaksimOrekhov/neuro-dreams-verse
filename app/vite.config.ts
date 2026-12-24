import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

import { validateAssets } from './scripts/validateAssets.ts'
import { live as manifest } from './src/content/live.ts'

export default defineConfig({
  base: './',
  plugins: [
    vue(),
    {
      name: 'validate-catalog',
      apply: 'build',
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
