import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  base: './',
  plugins: [vue()],
  build: {
    rollupOptions: { input: ['index.html', 'design-system/index.html', 'audit/index.html'] },
    license: { fileName: 'assets/licenses.md' },
  },
})
