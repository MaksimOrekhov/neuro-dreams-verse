import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import { fromApp } from '../account-stack.mjs'
import { serve } from '../../../app/scripts/studio-preview.mjs'

let bundle
async function reviewBundle() {
  const { build } = await import(pathToFileURL(fromApp.resolve('vite')))
  const { default: vue } = await import(pathToFileURL(fromApp.resolve('@vitejs/plugin-vue')))
  const entry = resolve('../app/review.js')
  const { output } = await build({
    root: resolve('../app'),
    configFile: false,
    base: './',
    publicDir: 'public',
    envFile: false,
    logLevel: 'silent',
    plugins: [
      vue(),
      {
        name: 'private-review',
        resolveId(id) {
          if (id === entry) return id
        },
        load(id) {
          if (id === entry)
            return `import {createApp} from 'vue'
import './src/theme.css'
import Review from './src/review/PrivateReview.vue'
createApp(Review,JSON.parse(document.querySelector('#data').textContent)).mount('#app')`
        },
      },
    ],
    build: {
      write: false,
      copyPublicDir: false,
      rollupOptions: {
        input: entry,
        output: { entryFileNames: 'review.js', assetFileNames: 'review-[hash][extname]' },
      },
    },
  })
  return output.map((item) => [
    item.fileName.endsWith('.css') ? 'review.css' : item.fileName,
    item.code ?? item.source,
  ])
}
export async function preview(report, objects) {
  bundle ??= reviewBundle()
  const assets = new Map(await bundle)
  for (const file of report.assets) {
    const bytes = objects.get(file.url)
    if (createHash('sha256').update(bytes).digest('hex') !== file.sha256)
      throw Error('Preview mismatch')
    assets.set(file.url.slice(2), bytes)
  }
  assets.set('brand/compact.svg', await readFile('../app/public/brand/compact.svg'))
  assets.set('brand/favicon.svg', await readFile('../app/public/brand/favicon.svg'))
  const { entry, frames } = report
  const files = new Map(report.assets.map((f) => [f.sha256, f.bytes]))
  // No credentials, operation ID, approval or private producer mappings in the browser.
  const data = JSON.stringify({
    entry,
    frames,
    unique: files.size,
    total: [...files.values()].reduce((a, b) => a + b, 0),
  }).replaceAll('<', '\\u003c')
  assets.set(
    'index.html',
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Private review · NeuroDreamsVerse</title>
<link rel="icon" href="./brand/favicon.svg"><link rel="stylesheet" href="./review.css"></head>
<body><div id="app"></div><script type="application/json" id="data">${data}</script><script type="module" src="./review.js"></script></body></html>`,
  )
  return serve(assets, entry.release.slug)
}
