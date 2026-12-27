import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, copyFile, rm } from 'node:fs/promises'
import { join, resolve, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'vite'
import vue from '@vitejs/plugin-vue'
import { renderToString } from 'vue/server-renderer'
import sharp from 'sharp'
import { writePages } from '../scripts/pages.ts'
import { validateEditorial } from '../src/content/editorial.ts'
import entries from '../src/content/published.json' with { type: 'json' }

test('publication, shared members, replacement, withdrawal and clean rebuild', async (t) => {
  await mkdir('.e2e-local', { recursive: true })
  const tmp = await mkdtemp(resolve('.e2e-local/lifecycle-'))
  sharp.cache(false)
  t.after(() => rm(tmp, { recursive: true, force: true, maxRetries: 4 }))
  await build({
    configFile: false,
    plugins: [vue()],
    publicDir: false,
    logLevel: 'error',
    build: { ssr: 'src/landingApp.ts', outDir: tmp },
  })
  const { createPages } = await import(pathToFileURL(join(tmp, 'landingApp.js')).href)
  const source = entries.find((e) => e.works.length === 4)
  function edition(size) {
    const works = Array.from({ length: size }, (_, i) => {
      const w = structuredClone(source.works[i % 4])
      w.id = 200 + i
      w.slug = 'piece-' + i
      for (const [role, file] of Object.entries(w.variants))
        file.url = './releases/series/' + w.slug + '-v1-' + role + '.webp'
      return w
    })
    return {
      release: {
        ...source.release,
        id: 'series',
        slug: 'series',
        members: works.map((w) => w.id),
        cover: 200,
      },
      works,
    }
  }
  for (const size of [1, 4, 10, 32]) {
    const { landing } = createPages([edition(size)])
    const html = await renderToString(await landing('collections/series/'))
    assert.equal(html.match(/href="wallpapers\//g)?.length, size + 1) // cover and members
    assert.ok(html.includes(size + ' artwork'))
  }
  const site = 'https://example.org/'
  const template = await readFile('landing.html', 'utf8')
  async function publish(list) {
    validateEditorial(list)
    const dir = await mkdtemp(join(tmp, 'build-'))
    const pages = createPages(list)
    for (const w of pages.catalog.artworks) {
      const file = join(dir, w.src)
      await mkdir(dirname(file), { recursive: true })
      const original = source.works[(w.id - 200 + w.variants.preview.version - 1) % 4]
      await copyFile(join('public', original.variants.preview.url), file)
    }
    await writePages(dir, site, template, pages)
    const xml = await readFile(join(dir, 'sitemap.xml'), 'utf8')
    const files = await readdir(join(dir, 'social'))
    assert.equal(files.length, pages.catalog.artworks.length + list.length)
    for (const file of files) {
      const { width, height, exif, xmp, format } = await sharp(join(dir, 'social', file)).metadata()
      assert.deepEqual(
        [width, height, format, exif, xmp],
        [1200, 600, 'jpeg', undefined, undefined],
      )
    }
    for (const [, url] of xml.matchAll(/<loc>(.*?)<\/loc>/g)) {
      if (url === site) continue
      const html = await readFile(join(dir, new URL(url).pathname, 'index.html'), 'utf8')
      assert.ok(html.includes('rel="canonical" href="' + url + '"'))
      assert.ok(files.some((name) => html.includes('/social/' + name)))
    }
    return {
      xml,
      files,
      html: await readFile(join(dir, 'collections/series/index.html'), 'utf8'),
      dir,
    }
  }
  const one = await publish([edition(1)])
  assert.ok(!one.xml.includes('piece-1'))
  const two = edition(2)
  const before = await publish([two])
  two.release.description = 'A second chapter.'
  two.release.cover = 201
  const updated = await publish([two])
  assert.ok(updated.html.includes('A second chapter.'))
  assert.notDeepEqual(before.files, updated.files)
  const image = two.works[0].variants.preview
  image.url = image.url.replace('v1', 'v2')
  image.version = 2
  const second = {
    release: {
      ...two.release,
      id: 'second',
      slug: 'second',
      number: 99,
      members: [200],
      cover: 200,
    },
    works: [],
  }
  const shared = await publish([two, second])
  assert.ok(!shared.files.includes(updated.files.find((f) => f.startsWith('wallpapers-piece-0-'))))
  assert.equal(shared.xml.match(/wallpapers\/piece-0/g).length, 1)
  const html = await readFile(join(shared.dir, 'wallpapers/piece-0/index.html'), 'utf8')
  assert.ok(html.includes('collections/series/') && html.includes('collections/second/'))
  assert.deepEqual((await publish([two, second])).files, shared.files)
  const withdrawn = await publish([edition(1)])
  assert.deepEqual(withdrawn.files, one.files)
  assert.equal(withdrawn.xml, one.xml)
  assert.deepEqual((await publish([two, second])).files, shared.files)
})
