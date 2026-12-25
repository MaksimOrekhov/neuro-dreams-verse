// Fixed editorial data for the approved screenshot set. Never write into dist.
import { build, preview } from 'vite'
import { resolve } from 'node:path'

const visual = process.argv[2] !== 'combined'
const buildOptions = {
  outDir: visual ? '.e2e-local/visual' : '.e2e-local/combined',
  emptyOutDir: true,
}
await build({
  mode: 'regression',
  base: '/neuro-dreams-verse/',
  resolve: visual ? { alias: { './published.json': resolve('tests/empty.json') } } : undefined,
  build: buildOptions,
})
await preview({
  base: '/neuro-dreams-verse/',
  build: buildOptions,
  preview: { host: '127.0.0.1', port: visual ? 4187 : 4186, strictPort: true },
})
