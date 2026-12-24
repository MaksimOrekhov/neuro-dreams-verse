// Fixed editorial data for the approved screenshot set. Never write into dist.
import { build, preview } from 'vite'
import { resolve } from 'node:path'

const buildOptions = { outDir: '.e2e-local', emptyOutDir: true }
await build({
  base: '/neuro-dreams-verse/',
  resolve: { alias: { './published.json': resolve('tests/empty.json') } },
  build: buildOptions,
})
await preview({
  base: '/neuro-dreams-verse/',
  build: buildOptions,
  preview: { host: '127.0.0.1', port: 4187, strictPort: true },
})
