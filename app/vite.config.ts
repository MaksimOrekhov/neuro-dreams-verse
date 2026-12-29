import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { publicEditions } from './src/content/publicCatalog.ts'
import { receipt } from './scripts/receipt.ts'
import editions from './src/content/published.json' with { type: 'json' }
import type { Edition } from './src/content/live.ts'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

import { generate } from './scripts/pages.ts'
import { site } from './src/publicLinks.ts'

import { validateAssets } from './scripts/validateAssets.ts'
import { live as manifest } from './src/content/live.ts'

const syncEnabled =
  process.env.NDV_IDENTITY === 'loopback' &&
  process.env.NDV_ACCOUNT_SYNC === '1' &&
  process.env.VITE_CATALOG_MODE === 'api'
let publicSite = site
let desktopStage: string | undefined
let desktopAvailable = false
let desktopPreview = false
const catalogDir = fileURLToPath(new URL('./desktop/', import.meta.url))
const tracked = existsSync(catalogDir + 'catalog.json')
let publicDesktop = false
export default defineConfig({
  resolve: syncEnabled
    ? {
        alias: {
          '@vue/devtools-api': fileURLToPath(
            new URL('./src/account/noDevtools.ts', import.meta.url),
          ),
        },
      }
    : undefined,
  base: './',
  define: {
    ...(tracked && !process.env.NDV_DESKTOP_STAGE
      ? { 'import.meta.env.VITE_DESKTOP_SOURCE': JSON.stringify('catalog') }
      : {}),
    'import.meta.env.NDV_ACCOUNT_SYNC': JSON.stringify(syncEnabled),
    'import.meta.env.VITE_CATALOG_SOURCE': JSON.stringify(
      createHash('sha256')
        .update(process.env.NDV_DEV_API ?? 'same-origin')
        .digest('hex'),
    ),
  },
  server: process.env.NDV_DEV_API
    ? {
        watch: { usePolling: true, interval: 400, ignored: ['**/.e2e-local/**'] },
        proxy: {
          '^/media/v1/': process.env.NDV_DEV_API,
          '/health': process.env.NDV_DEV_API,
          '/api': { target: process.env.NDV_DEV_API, changeOrigin: false },
        },
      }
    : undefined,
  plugins: [
    vue(),
    {
      name: 'desktop-editions',
      apply: 'build',
      configResolved(config) {
        const enabled = config.env.VITE_DESKTOP_WALLPAPERS === 'true'
        publicDesktop =
          enabled && tracked && config.mode === 'production' && !process.env.NDV_DESKTOP_STAGE
        desktopPreview =
          enabled &&
          !publicDesktop &&
          config.mode === 'production' &&
          config.env.VITE_DESKTOP_SOURCE === 'preview'
        desktopStage =
          enabled && config.mode !== 'regression' && !desktopPreview
            ? process.env.NDV_DESKTOP_STAGE
            : undefined
      },
      load(id) {
        // Vite emits glob assets before Rollup removes unused dynamic imports.
        if (!desktopPreview && id.endsWith('/src/moonlight/desktop/previewSet.ts'))
          return 'export const samples = []'
      },
      async buildStart() {
        desktopAvailable = false
        if (!desktopStage && !publicDesktop) return
        // Mobile-only Docker and browser fixtures deliberately omit the importer.
        const moduleUrl = new URL('./scripts/desktop-static.mjs', import.meta.url)
        const { desktopAssets, emitSnapshot } = await import(moduleUrl.href)
        const emit = (fileName: string, source: Buffer | string) => {
          if (fileName === 'desktop/catalog.json')
            desktopAvailable = JSON.parse(String(source)).editions.length > 0
          this.emitFile({ type: 'asset', fileName, source })
        }
        if (publicDesktop) {
          const reader = new URL('./scripts/desktop-public.mjs', import.meta.url)
          const { repository } = await import(reader.href)
          await emitSnapshot(await repository(catalogDir), emit)
        } else await desktopAssets(desktopStage, emit)
      },
      transformIndexHtml() {
        if (desktopAvailable)
          return [{ tag: 'meta', attrs: { name: 'ndv-desktop', content: 'available' } }]
      },
    },
    {
      // snapshot's regression fallback normally pulls the entire demo manifest into JS.
      // Keep build-time validation on the full history, ship only current editions.
      name: 'origin-catalog',
      apply: (_, env) => env.command === 'build' && env.mode !== 'regression',
      enforce: 'pre',
      load(id) {
        if (id.endsWith('/src/content/published.json'))
          return JSON.stringify(publicEditions(editions as Edition[]))
        if (id.endsWith('/src/content/live.ts'))
          return `import entries from './published.json'
            import { publicCatalog } from './publicCatalog.ts'
            export const live = publicCatalog(entries)`
      },
    },
    {
      name: 'public-pages',
      apply: (_, env) => env.command === 'build' && env.mode !== 'regression',
      config(config) {
        config.build!.rollupOptions!.input = ['index.html', 'landing.html']
      },
      configResolved(config) {
        publicSite = config.env.VITE_PUBLIC_SITE || site
      },
      async writeBundle(options) {
        await generate(options.dir!, publicSite)
      },
    },
    {
      name: 'local-identity',
      configureServer(server) {
        const enabled = process.env.NDV_IDENTITY === 'loopback'
        const loopback = '127.0.0.1'
        if (
          enabled &&
          (server.config.server.host !== loopback ||
            process.env.VITE_CATALOG_MODE !== 'api' ||
            !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(process.env.NDV_DEV_API ?? ''))
        )
          throw Error('Invalid loopback identity proxy')
        server.middlewares.use((req, res, next) => {
          const path = req.url?.split('?')[0]
          if (
            path !== '/identity.html' &&
            !path?.startsWith('/api/v1/auth/') &&
            path !== '/api/v1/me' &&
            !path?.startsWith('/api/v1/me/')
          ) {
            // Viewer cookies belong to the loopback host across ports. Keep
            // them out of upstream catalog, health and media requests.
            if (
              path?.startsWith('/api') ||
              path?.startsWith('/media/') ||
              path?.startsWith('/health')
            )
              delete req.headers.cookie
            return next()
          }
          res.setHeader('Cache-Control', 'no-store')
          if (
            !enabled ||
            req.socket.remoteAddress !== loopback ||
            req.headers.host !== loopback + ':' + req.socket.localPort
          ) {
            res.statusCode = 404
            return res.end()
          }
          if (path !== '/identity.html') return next()
          res.setHeader('Content-Type', 'text/html; charset=utf-8')
          res.setHeader(
            'Content-Security-Policy',
            "frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
          )
          res.end(
            '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Local sessions · NDV</title><div id="app"></div><script type="module" src="/src/identity-page.ts"></script></html>',
          )
        })
      },
    },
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
            releases: publicEditions(editions as Edition[]).map((e) => receipt(e, 'public')),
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
