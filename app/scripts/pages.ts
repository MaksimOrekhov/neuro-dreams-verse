import { build } from 'vite'
import vue from '@vitejs/plugin-vue'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { mkdir, readdir, readFile, writeFile, unlink } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { renderToString } from 'vue/server-renderer'
import { card } from './social.ts'
import type { Volume } from '../src/collections.ts'
import type { Wallpaper } from '../src/catalog.ts'
import { collectionPath, wallpaperPath } from '../src/publicLinks.ts'

const escape = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
export function metadata(
  entry: Wallpaper | Volume,
  site: string,
  path: string,
  image: string,
  suffix = '',
) {
  const collection = 'works' in entry
  const work = collection ? entry.cover : entry
  const title =
    entry.name +
    suffix +
    (collection ? ' · Wallpaper collection' : ' · Phone wallpaper') +
    ' | NeuroDreamsVerse'
  const description = collection ? entry.description : entry.alt
  const url = new URL(path, site).href
  const alt = collection
    ? entry.name +
      ' — ' +
      [work, ...entry.works.filter((w) => w !== work)]
        .slice(0, 3)
        .map((w) => w.name)
        .join(', ')
    : work.alt
  const tags: Record<string, string> = {
    description,
    'og:type': 'website',
    'og:site_name': 'NeuroDreamsVerse',
    'og:url': url,
    'og:title': title,
    'og:description': description,
    'og:image': image,
    'og:image:width': '1200',
    'og:image:height': '600',
    'og:image:type': 'image/jpeg',
    'og:image:alt': alt,
    'twitter:card': 'summary_large_image',
    'twitter:title': title,
    'twitter:description': description,
    'twitter:image': image,
    'twitter:image:alt': alt,
  }
  const structured = {
    '@context': 'https://schema.org',
    name: entry.name,
    url,
    description,
    ...(collection
      ? {
          '@type': 'CollectionPage',
          image: new URL(work.src, site).href,
          hasPart: entry.works.map((w) => ({
            '@type': 'WebPage',
            url: new URL(wallpaperPath(w.slug), site).href,
            name: w.name,
          })),
        }
      : { '@type': 'ImageObject', contentUrl: new URL(work.src, site).href }),
  }
  return [
    `<title>${escape(title)}</title>`,
    `<link rel="canonical" href="${escape(url)}">`,
    ...Object.entries(tags).map(
      ([k, v]) =>
        `<meta ${k.startsWith('og:') ? 'property' : 'name'}="${k}" content="${escape(v)}">`,
    ),
    `<script type="application/ld+json">${JSON.stringify(structured).replaceAll('<', '\\u003c')}</script>`,
  ].join('\n')
}

export async function generate(dir: string, site: string) {
  const root = new URL(site)
  if (
    root.protocol !== 'https:' ||
    root.search ||
    root.hash ||
    root.username ||
    root.password ||
    !site.endsWith('/')
  )
    throw Error('Use an HTTPS directory for VITE_PUBLIC_SITE')
  const outDir = resolve('.e2e-local/render')
  await build({
    configFile: false,
    plugins: [vue()],
    publicDir: false,
    logLevel: 'error',
    build: { ssr: 'src/landingApp.ts', outDir, emptyOutDir: true },
  })
  const { createPages } = (await import(
    pathToFileURL(join(outDir, 'landingApp.js')).href + '?build=' + Date.now()
  )) as typeof import('../src/landingApp')
  // Use Vite's content-hashed fonts, including in an isolated Studio build.
  const fonts = (await readdir(join(dir, 'assets')))
    .filter((file) => /^(dm-sans|cormorant-garamond)-latin-wght-[\w-]+\.woff2$/.test(file))
    .map(
      (file) =>
        `<link rel="preload" as="font" type="font/woff2" crossorigin href="./assets/${file}">`,
    )
    .join('\n')
  const withFonts = async (name: string) =>
    (await readFile(join(dir, name), 'utf8')).replace('<!--fonts-->', fonts)
  await writeFile(join(dir, 'index.html'), await withFonts('index.html'))
  const template = await withFonts('landing.html')
  await unlink(join(dir, 'landing.html'))
  await writePages(dir, site, template, createPages())
}
export async function writePages(
  dir: string,
  site: string,
  template: string,
  { catalog, landing }: ReturnType<typeof import('../src/landingApp').createPages>,
) {
  await mkdir(join(dir, 'social'), { recursive: true })
  const urls = [site]
  const titles = new Set<string>()
  let images = 0,
    html = 0
  for (const entry of [...catalog.artworks, ...catalog.volumes]) {
    const collection = 'works' in entry
    const path = collection ? collectionPath(entry.slug) : wallpaperPath(entry.slug)
    const start = performance.now()
    const bytes = await card(
      dir,
      collection ? [entry.cover, ...entry.works.filter((w) => w !== entry.cover)] : [entry],
      collection ? 'B' : 'A',
    )
    const file =
      'social/' +
      path.replaceAll('/', '-') +
      createHash('sha256').update(bytes).digest('hex').slice(0, 16) +
      '.jpg'
    await writeFile(join(dir, file), bytes)
    const mid = performance.now()
    const key = collection + entry.name
    const head = metadata(
      entry,
      site,
      path,
      new URL(file, site).href,
      titles.has(key) ? ' · ' + entry.slug : '',
    )
    titles.add(key)
    const body = await renderToString(await landing(path))
    const page = template
      .replace('<!--metadata-->', () => head)
      .replace('<div id="app"></div>', () => `<div id="app" data-path="${path}">${body}</div>`)
    await mkdir(join(dir, path), { recursive: true })
    await writeFile(join(dir, path, 'index.html'), page)
    urls.push(new URL(path, site).href)
    images += mid - start
    html += performance.now() - mid
  }
  await writeFile(
    join(dir, 'sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((url) => '<url><loc>' + escape(url) + '</loc></url>').join('\n')}\n</urlset>\n`,
  )
  if (new URL(site).pathname === '/')
    await writeFile(
      join(dir, 'robots.txt'),
      'User-agent: *\nAllow: /\nSitemap: ' + site + 'sitemap.xml\n',
    )
  console.log({ images, html, peakKiB: process.resourceUsage().maxRSS })
}
