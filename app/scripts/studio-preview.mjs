import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { build } from 'vite'
import vue from '@vitejs/plugin-vue'
import { manifest } from '../src/content/manifest.ts'
import { combine, live } from '../src/content/live.ts'

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
}
const guard = `<script type="module" src="./review-guard.js"></script>`
// Serve a finite in-memory allowlist. No Vite dev server or filesystem middleware.
export async function previewFiles({ root, entries = [], result, desktop }) {
  const next = desktop
    ? []
    : [...entries.filter((e) => e.release.id !== result.entry.release.id), result.entry]
  const catalog = desktop ? live : combine(manifest, next)
  const files = new Map()
  const bundle = await build({
    root,
    configFile: false,
    ...(desktop && {
      define: {
        'import.meta.env.VITE_DESKTOP_WALLPAPERS': '"true"',
        'import.meta.env.VITE_DESKTOP_SOURCE': '"catalog"',
        'import.meta.env.VITE_CATALOG_MODE': '"static"',
      },
    }),
    publicDir: 'public',
    envFile: false,
    logLevel: 'silent',
    base: './',
    plugins: [
      vue(),
      {
        name: 'pending-edition',
        enforce: 'pre',
        load(id) {
          if (desktop) {
            if (id.endsWith('/src/moonlight/desktop/previewSet.ts'))
              return 'export const samples=[]'
            return
          }
          if (id.endsWith('/src/content/published.json')) return JSON.stringify(next)
        },
      },
    ],
    build: { write: false, copyPublicDir: false, reportCompressedSize: false },
  })
  for (const item of bundle.output) {
    const data = item.type === 'asset' ? item.source : item.code
    files.set(
      item.fileName,
      item.fileName === 'index.html'
        ? String(data).replace(
            '</head>',
            (desktop ? '<meta name="ndv-desktop" content="available">' : guard) + '</head>',
          )
        : data,
    )
  }
  files.set(
    'review-guard.js',
    `
 document.title='Private review · '+document.title
 document.addEventListener('click',e=>{
 if(e.target.closest('a[download],.viewer .actions button,[aria-label="Copy wallpaper link"],button.file,[data-act="download"],[data-act="webp"],[data-act="jpg"],[data-act="send"],[data-act="share"],[data-act="copy"]')){
 e.preventDefault()
 e.stopImmediatePropagation()
 }
 },true)
 `,
  )
  for (const name of [
    'logo.svg',
    'moonlit-valley.webp',
    'devices.json',
    'seal.svg',
    'brand/favicon.svg',
    'brand/apple-touch-icon.png',
  ])
    files.set(name, await readFile(join(root, 'public', name)))
  for (const work of catalog.works) {
    const location = result?.entry.works.includes(work) ? result.stage : join(root, 'public')
    for (const v of Object.values(work.variants))
      files.set(v.url.slice(2), await readFile(join(location, v.url)))
  }
  if (desktop) {
    const { emitSnapshot } = await import('./desktop-static.mjs')
    await emitSnapshot(desktop, (name, bytes) => files.set(name, bytes))
  }
  return files
}
export async function serve(files, slug, ttl = 600000) {
  const prefix = '/' + randomBytes(24).toString('hex') + '/'
  const server = createServer((req, res) => {
    const url = req.url.replace(/\.webp\?retry=\d+$/, '.webp')
    const name = url.startsWith(prefix) ? url.slice(prefix.length) || 'index.html' : null
    if (
      req.headers.host !== '127.0.0.1:' + server.address().port ||
      req.method !== 'GET' ||
      !files.has(name)
    ) {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, {
      'Content-Type': types[extname(name)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'Permissions-Policy': 'web-share=(), clipboard-write=()',
      'Content-Security-Policy':
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
    })
    res.end(files.get(name))
  })
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok))
  const url = 'http://127.0.0.1:' + server.address().port + prefix
  function close() {
    clearTimeout(timer)
    server.close()
    server.closeAllConnections()
    files.clear()
  }
  const timer = setTimeout(close, ttl)
  return {
    info: {
      url,
      release: url + '#/collections/' + slug,
      expiresAt: new Date(Date.now() + ttl).toISOString(),
    },
    close,
  }
}
export async function openPreview(args) {
  const session = await serve(await previewFiles(args), args.result?.entry.release.slug)
  if (args.desktop) session.info.release = session.info.url + '#/desktop'
  process.once('SIGTERM', session.close)
  process.once('SIGINT', session.close)
  return session.info
}
