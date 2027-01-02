// Run from app after the release gate, Vite and acceptance-pages. Test the exact
// bytes from dist in an isolated browser. No dev server or remote requests.
import { existsSync } from 'node:fs'
import { git } from './identity.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium, expect } from '@playwright/test'
import sharp from 'sharp'
import { buildCatalog } from '../src/catalog.ts'
import { publicCatalog, publicEditions } from '../src/content/publicCatalog.ts'
import history from '../src/content/published.json' with { type: 'json' }
import { defaults, results } from '../src/filters.ts'
import { expandCollections, expandGrid } from './readback.mjs'
import { site, collectionPath, wallpaperPath } from '../src/publicLinks.ts'

const hasDesktop =
  existsSync('desktop/catalog.json') &&
  JSON.parse(await readFile('desktop/catalog.json', 'utf8')).editions.length > 0
const started = performance.now()
const { values } = parseArgs({ options: { chrome: { type: 'boolean' } } })
const revision = process.env.GITHUB_SHA || 'local'
const base = process.env.VITE_PUBLIC_SITE || site
const absolute = (path) => new URL(path, base).href
const target = publicEditions(history).at(-1)
assert.ok(
  target && target === history.at(-1) && target.works.length,
  'Expected a new public edition',
)
const catalog = buildCatalog(publicCatalog(history))
const newest = [...catalog.releases].sort(
  (a, b) => b.publishedAt.localeCompare(a.publishedAt) || b.number - a.number,
)
const members = (release) => release.members.map((id) => catalog.byId.get(id))
const parents = new Map(catalog.artworks.map((w) => [w.id, []]))
for (const r of newest) for (const id of r.members) parents.get(id).push(collectionPath(r.slug))

// Parse source HTML before hydration. A client-side repair must not hide a
// broken search result, share card, accessible image or no-JS download.
function inspect({ html, collection }) {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  function one(selector) {
    const matches = doc.querySelectorAll(selector)
    if (matches.length !== 1) throw Error('Expected exactly one ' + selector)
    return matches[0]
  }
  const tags = {}
  for (const node of doc.querySelectorAll('meta[name],meta[property]')) {
    const key = node.getAttribute('property') ?? node.name
    if (key === 'viewport' || key === 'theme-color') continue
    if (
      node.parentElement !== doc.head ||
      Object.hasOwn(tags, key) ||
      node.hasAttribute('property') !== key.startsWith('og:')
    )
      throw Error('Invalid metadata field ' + key)
    tags[key] = node.content
  }
  const hero = one(collection ? '.collection .cover img' : '.work > .portrait img')
  const links = collection ? doc.querySelector('.collection .within .grid') : doc
  return {
    path: one('#app').dataset.path,
    root: one('head base').getAttribute('href'),
    title: one('head title').textContent,
    canonical: one('head link[rel="canonical"]').getAttribute('href'),
    tags,
    structured: JSON.parse(one('head script[type="application/ld+json"]').textContent),
    heading: one('h1').textContent.trim().replaceAll('\u00a0', ' '),
    preview: hero.getAttribute('src'),
    alt: hero.alt,
    description: one(collection ? '.collection .series p' : '.work .wide-extras p').textContent,
    links: Array.from(
      links.querySelectorAll(collection ? 'a.target' : '.work .info a.series'),
      (a) => {
        const link = a.getAttribute('href')
        return collection
          ? [
              link,
              a.closest('article').querySelector('.picture img').getAttribute('src'),
              a.textContent.trim().replaceAll('\u00a0', ' '),
            ]
          : link
      },
    ),
    original: collection ? null : one('a[download]').getAttribute('href'),
  }
}

async function staticPages(page) {
  const titles = new Set()
  const urls = [base]
  async function check(item) {
    const collection = !!item.members
    const path = collection ? collectionPath(item.slug) : wallpaperPath(item.slug)
    const url = absolute(path)
    urls.push(url)
    const key = collection + item.title
    const suffix = titles.has(key) ? ' · ' + item.slug : ''
    titles.add(key)
    const title =
      item.title +
      suffix +
      (collection ? ' · Wallpaper collection' : ' · Phone wallpaper') +
      ' | NeuroDreamsVerse'
    const works = collection ? members(item) : []
    const cover = collection ? catalog.byId.get(item.cover) : item
    const description = collection ? item.description : item.alt
    const alt = collection
      ? item.title +
        ' — ' +
        [cover, ...works.filter((w) => w !== cover)]
          .slice(0, 3)
          .map((w) => w.title)
          .join(', ')
      : item.alt
    const html = await readFile(join('dist', path, 'index.html'), 'utf8')
    const actual = await page.evaluate(inspect, { html, collection })
    const image = actual.tags['og:image']
    assert.ok(image.startsWith(base), path)
    const file = image.slice(base.length)
    assert.match(file, /^social\/[a-z0-9-]+-[a-f0-9]{16}\.jpg$/)
    const card = sharp(join('dist', file), { failOn: 'warning' })
    const { width, height, format, exif, xmp } = await card.metadata()
    assert.deepEqual(
      [width, height, format, exif, xmp],
      [1200, 600, 'jpeg', undefined, undefined],
      path,
    )
    await card.resize(1, 1).toBuffer()
    assert.deepEqual(
      actual,
      {
        path,
        root: '../../',
        title,
        canonical: url,
        tags: {
          'ndv-revision': revision,
          ...(hasDesktop ? { 'ndv-desktop': 'available' } : {}),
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
        },
        structured: {
          '@context': 'https://schema.org',
          name: item.title,
          url,
          description,
          ...(collection
            ? {
                '@type': 'CollectionPage',
                image: absolute(cover.src),
                hasPart: works.map((w) => ({
                  '@type': 'WebPage',
                  url: absolute(wallpaperPath(w.slug)),
                  name: w.title,
                })),
              }
            : { '@type': 'ImageObject', contentUrl: absolute(cover.src) }),
        },
        heading: item.title,
        preview: cover.src,
        alt: cover.alt,
        description,
        links: collection
          ? works.map((w) => [wallpaperPath(w.slug), w.variants.thumb.url, w.title])
          : parents.get(item.id),
        original: collection ? null : item.variants.download.url,
      },
      path,
    )
  }
  const entries = [...catalog.artworks, ...catalog.releases]
  for (let i = 0; i < entries.length; i += 8) await Promise.all(entries.slice(i, i + 8).map(check))
  const xml = await readFile('dist/sitemap.xml', 'utf8')
  const locs = await page.evaluate((source) => {
    const doc = new DOMParser().parseFromString(source, 'application/xml')
    const root = doc.documentElement
    if (
      root.localName !== 'urlset' ||
      root.namespaceURI !== 'http://www.sitemaps.org/schemas/sitemap/0.9' ||
      doc.querySelector('parsererror')
    )
      throw Error('Invalid sitemap')
    return Array.from(root.children, (node) => {
      const loc = node.firstElementChild
      if (
        node.localName !== 'url' ||
        node.children.length !== 1 ||
        loc.localName !== 'loc' ||
        loc.childElementCount ||
        loc.namespaceURI !== root.namespaceURI ||
        node.namespaceURI !== root.namespaceURI
      )
        throw Error('Invalid sitemap entry')
      return loc.textContent
    })
  }, xml)
  assert.deepEqual(locs.sort(), urls.sort(), 'sitemap')
  return urls.length
}

async function gallery(page, url) {
  await page.goto(url + '#/wallpapers')
  await expect(page.locator('meta[name="ndv-revision"]')).toHaveAttribute('content', revision)
  async function tiles(works, order) {
    const list = await expandGrid(
      page,
      order === 'release' ? '.collection .within' : '.wrap',
      works.length,
    )
    await expect(list.locator('img[src]')).toHaveCount(works.length)
    const actualSources = await list.evaluateAll((nodes) =>
      nodes.map((b) => b.querySelector('img').getAttribute('src')),
    )
    const expected = results(works, 'All', defaults(), order)
    for (const [index, work] of expected.entries())
      assert.ok(
        Object.values(work.variants).some((v) => v.url === actualSources[index]),
        'Wrong source for ' + work.slug,
      )
    assert.deepEqual(
      await list.evaluateAll((nodes) =>
        nodes.map((b) => [
          Number(b.dataset.work),
          b.querySelector('.target').textContent.trim().replaceAll('\u00a0', ' '),
          b.dataset.preview,
          b.querySelector('img').getAttribute('alt'),
          b.querySelector('a[id^="preview-"]').getAttribute('aria-label'),
        ]),
      ),
      expected.map((w) => [w.id, w.title, w.variants.preview.url, w.alt, 'Preview ' + w.title]),
    )
  }
  await tiles(catalog.artworks, 'catalog')
  await page.goto(url + '#/collections')
  const links = await expandCollections(page, catalog.releases.length)
  assert.deepEqual(
    await links.evaluateAll((nodes) => nodes.map((a) => a.getAttribute('href'))),
    newest.map((r) => '#/collections/' + r.slug),
  )
  const { release, works } = target
  await page.locator('.exhibit a[href="#/collections/' + release.slug + '"]').click()
  await expect(page.locator('h1')).toHaveText(release.title)
  const cover = page.locator('.collection .cover img[src]')
  await expect(cover).toBeVisible()
  const coverUrl = await cover.getAttribute('src')
  assert.ok(
    Object.values(catalog.byId.get(release.cover).variants).some((v) => v.url === coverUrl),
    'Wrong collection cover',
  )
  await tiles(members(release), 'release')
  // Keep the existing pre-deploy route checks for previous editions in
  // this isolated context. Exercise the new downloads more thoroughly below.
  for (const previous of publicEditions(history).slice(0, -1)) {
    await page.goto(url + '#/collections/' + previous.release.slug)
    await expect(page.locator('h1')).toHaveText(previous.release.title)
    await tiles(members(previous.release), 'release')
    for (const work of previous.works) {
      await page.goto(url + '#/wallpapers?art=' + work.slug)
      const editor = page.locator('.editor')
      await expect(editor.locator('h1')).toHaveText(work.title)
      await expect(editor.locator('a[download]')).toHaveAttribute(
        'href',
        work.variants.download.url,
      )
      await expect(editor.locator('[data-act=jpg]')).toBeEnabled()
    }
  }
  for (const work of works) {
    await page.goto(url + '#/wallpapers?art=' + work.slug)
    const editor = page.locator('.editor')
    await expect(editor.locator('h1')).toHaveText(work.title)
    const original = editor.locator('a[download]')
    const { preview, download } = work.variants
    await expect(original).toHaveAttribute('href', download.url)
    await expect(editor.locator('[data-act=jpg]')).toBeEnabled()
    const image = editor.locator('.phone img.current')
    await expect(image).toHaveAttribute('src', preview.url)
    assert.deepEqual(await image.evaluate((img) => [img.naturalWidth, img.naturalHeight]), [
      preview.width,
      preview.height,
    ])
    assert.ok(
      await image.evaluate((img) => {
        const frame = img.closest('.phone').getBoundingClientRect()
        const rect = img.getBoundingClientRect()
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 1
        const ctx = canvas.getContext('2d')
        const x = ((frame.x + frame.width / 2 - rect.x) * img.naturalWidth) / rect.width
        const y = ((frame.y + frame.height / 2 - rect.y) * img.naturalHeight) / rect.height
        ctx.drawImage(img, x, y, 1, 1, 0, 0, 1, 1)
        return frame.width > 0 && frame.height > 0 && ctx.getImageData(0, 0, 1, 1).data[3] === 255
      }),
      'Empty preview ' + work.slug,
    )
    const [file] = await Promise.all([page.waitForEvent('download'), original.click()])
    const bytes = await readFile(await file.path())
    assert.equal(bytes.length, download.bytes)
    assert.ok(bytes.equals(await readFile(join('public', download.url))), work.slug)
    await file.delete()
  }
}

async function desktopRelease(page, url) {
  // Mobile releases retain their original browser budget. The gate already
  // proved a single append, so only the last Desktop edition is new.
  if (process.env.GITHUB_EVENT_PATH) {
    const event = JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH, 'utf8'))
    const before = event.pull_request?.base.sha ?? event.before
    assert.match(before, /^[a-f0-9]{40}$/)
    if (!git(process.cwd(), 'diff', '--name-only', before, revision, '--', 'desktop/catalog.json'))
      return 0
  } else if (!existsSync('desktop/catalog.json')) return 0
  const snapshot = JSON.parse(await readFile('dist/desktop/catalog.json', 'utf8'))
  const edition = snapshot.editions.at(-1)
  assert.ok(edition?.works.length)
  await page.goto(url + '#/desktop')
  await expect(page.locator('.desktop-page .tile').first()).toBeVisible()
  for (const work of edition.works) {
    await page.goto(url + '#/desktop?view=' + work.slug)
    const viewer = page.locator('.detail [role=dialog]')
    await expect(viewer.locator('h1')).toHaveText(work.title)
    const image = viewer.locator('.frame img')
    await expect(image).toHaveAttribute('src', url + 'desktop/' + work.preview.path)
    await image.evaluate((img) => img.decode())
    const { qhd, fullHd, uhd } = work.downloads
    const options = [qhd, fullHd, uhd].filter(Boolean)
    const resolution = viewer.getByRole('button', { name: /^Resolution,/ })
    for (const [index, file] of options.entries()) {
      await resolution.click()
      const choices = page.getByRole('listbox', { name: 'Resolution' }).getByRole('option')
      await expect(choices).toHaveCount(options.length)
      await choices.nth(index).click()
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        viewer.getByRole('button', { name: 'Download', exact: true }).click(),
      ])
      const bytes = await readFile(await download.path())
      assert.equal(bytes.length, file.bytes)
      assert.ok(bytes.equals(await readFile(join('desktop', file.path))), work.slug)
      await download.delete()
    }
  }
  return edition.works.length
}

const browser = await chromium.launch(values.chrome ? { channel: 'chrome' } : {})
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
    offline: true,
  })
  const errors = []
  const url = 'http://127.0.0.1' + new URL(base).pathname
  // Fulfil every request from dist. Never let a failing probe fall back to a live site.
  await context.route('**/*', async (route) => {
    const request = route.request()
    const file = request.url().slice(url.length) || 'index.html'
    if (
      request.method() !== 'GET' ||
      !request.url().startsWith(url) ||
      !/^[\w./-]+$/.test(file) ||
      file.includes('..')
    ) {
      errors.push('Unexpected request')
      return route.abort()
    }
    await route.fulfill({ path: join('dist', file) })
  })
  await context.routeWebSocket('**/*', async (socket) => {
    errors.push('Unexpected WebSocket')
    await socket.close()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  const start = performance.now()
  const pages = await staticPages(page)
  const ready = performance.now()
  await gallery(page, url)
  const desktopWorks = await desktopRelease(page, url)
  assert.deepEqual(errors, [])
  const end = performance.now()
  console.log(
    JSON.stringify({
      revision,
      collections: catalog.releases.length,
      works: catalog.artworks.length,
      pages,
      release: target.release.id,
      desktopWorks,
      checkedWorks: target.works.length,
      staticMs: Math.round(ready - start),
      browserMs: Math.round(end - ready),
      elapsedMs: Math.round(end - started),
    }),
  )
} finally {
  await browser.close()
}
