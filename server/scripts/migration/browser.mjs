/* global document,requestAnimationFrame,getComputedStyle */
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, cp, writeFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, resolve, join } from 'node:path'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { createApplication } from '../../src/application.ts'
import { fixture, review } from './fixture.mjs'
import { migrate } from './engine.mjs'
import { approved } from './source.mjs'
import { grade } from '../../../app/src/moonlight/lighting.ts'
import { planGallery } from '../../../scripts/production-catalog.mjs'
import { checkWeb } from '../../../scripts/production-browser.mjs'
import entries from '../../../app/src/content/published.json' with { type: 'json' }

const requireApp = createRequire(new URL('../../../app/package.json', import.meta.url))
const { chromium, firefox, webkit, expect } = requireApp('@playwright/test')
const sharp = requireApp('sharp')
const gallery = planGallery(entries)
const site = 'https://ndverse.net/'
const tag = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const reviewDir = resolve(process.env.NDV_SHOTS ?? '.local/migration-shots')
const app = resolve('../app')
const sizes = [
  [320, 568],
  [390, 844],
  [768, 1024],
  [1280, 720],
  [1440, 900],
  [1920, 1080],
]
const routes = [
  'home',
  'wallpapers',
  'collections',
  ...gallery.releases.map((r) => 'collections/' + r.slug),
  ...gallery.works.map((w) => 'wallpapers?art=' + w.slug),
]
async function origin(api) {
  const dir = await mkdtemp(join(tmpdir(), 'ndv-origin-'))
  const env = {
    ...process.env,
    VITE_PUBLIC_SITE: site,
    VITE_CATALOG_MODE: api ? 'migration' : 'static',
    GITHUB_SHA: tag,
  }
  await mkdir(join(dir, 'src/content'), { recursive: true })
  for (const file of ['publicCatalog.ts', 'published.json'])
    await cp(join(app, 'src/content', file), join(dir, 'src/content', file))
  await cp(resolve('../production/static.mjs'), join(dir, 'static.mjs'))
  execFileSync(
    process.execPath,
    [
      join(app, 'node_modules/vite/bin/vite.js'),
      'build',
      '--mode',
      'origin',
      '--outDir',
      join(dir, 'dist'),
    ],
    { cwd: app, env, stdio: 'inherit' },
  )
  execFileSync(process.execPath, ['--experimental-strip-types', 'static.mjs'], { cwd: dir, env })
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css',
    '.js': 'text/javascript',
    '.webp': 'image/webp',
    '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.woff2': 'font/woff2',
    '.xml': 'application/xml',
    '.json': 'application/json',
  }
  const server = createServer(async (req, res) => {
    try {
      let path = new URL(req.url, 'http://127.0.0.1').pathname
      if (api && (path === '/api/v1/catalog' || path.startsWith('/media/v1/'))) {
        const response = await fetch(api + path, { redirect: 'error' })
        res.writeHead(response.status, {
          'content-type': response.headers.get('content-type'),
          etag: response.headers.get('etag') ?? '',
        })
        return res.end(Buffer.from(await response.arrayBuffer()))
      }
      if (path.endsWith('/')) path += 'index.html'
      if (!/^\/[A-Za-z0-9._/-]+$/.test(path) || path.includes('..')) throw Error()
      const file = await readFile(join(dir, 'origin', path))
      res.setHeader('content-type', types[extname(path)] ?? 'text/plain')
      res.end(file)
    } catch {
      res.writeHead(404)
      res.end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    base: 'http://127.0.0.1:' + server.address().port + '/',
    close: async () => {
      server.close()
      await rm(dir, { recursive: true, force: true, maxRetries: 3 })
    },
  }
}
async function match(engine, bases) {
  const browser = await engine.launch()
  const name = engine.name()
  const rows = []
  try {
    for (const [width, height] of sizes) {
      const pages = await Promise.all(
        bases.map(() =>
          browser.newPage({
            viewport: { width, height },
            reducedMotion: 'reduce',
            locale: 'en-US',
            timezoneId: 'UTC',
          }),
        ),
      )
      for (const p of pages) {
        await p.clock.setFixedTime(new Date('2026-12-25T10:42:00Z'))
        p.setDefaultTimeout(15000)
      }
      for (const [i, route] of routes.entries()) {
        const key = [name, width, height, i].join('-')
        const [a, b] = await Promise.all(
          pages.map(async (p, index) => {
            await p.goto(bases[index] + '?case=' + i + '#/' + route)
            await expect(p.locator('h1').first()).toBeVisible()
            if (route.includes('?art=')) {
              await expect(p.locator('.editor [data-act=jpg]')).toBeEnabled()
              await expect(p.locator('.editor a[download]')).toHaveAttribute(
                'href',
                index ? /^\/media\/v1\// : /^\.\/releases\//,
              )
            }
            await expect(p.locator('.catalog-note')).toHaveCount(0)
            await p.evaluate(async () => {
              await document.fonts.ready
              await Promise.all(
                [...document.images].map((image) => {
                  image.loading = 'eager'
                  return image.decode()
                }),
              )
              await new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(resolve)),
              )
            })
            assert.ok((await p.evaluate(() => document.documentElement.scrollWidth)) <= width)
            const file = await p.screenshot({
              path: join(reviewDir, key + (index ? '-after.png' : '-before.png')),
              animations: 'disabled',
              caret: 'hide',
            })
            return sharp(file).removeAlpha().raw().toBuffer()
          }),
        )
        assert.equal(a.length, b.length)
        let changed = 0,
          large = 0
        for (let j = 0; j < a.length; j++) {
          const diff = Math.abs(a[j] - b[j])
          if (diff) changed++
          if (diff > 30) large++
        }
        rows.push({ key, name, width, height, route, changed, large, channels: a.length })
        if (changed) console.log('difference', key, route, changed, large)
      }
      await Promise.all(pages.map((p) => p.close()))
      console.log('verified', name, width)
      await writeFile(join(reviewDir, name + '.json'), JSON.stringify(rows))
    }
  } finally {
    await browser.close()
  }
  return rows
}
async function interact(base) {
  const browser = await chromium.launch()
  try {
    const p = await browser.newPage()
    p.setDefaultTimeout(12000)
    const button = (name) => p.getByRole('button', { name, exact: true })
    const dialog = p.locator('.editor')
    const work = gallery.works[0]
    const release = gallery.releases.at(-1)
    await p.goto(
      base +
        '#/wallpapers?theme=' +
        work.theme.toLowerCase() +
        '&q=' +
        encodeURIComponent(work.title),
    )
    await p.locator('#open-' + work.id).waitFor()
    await button('Save ' + work.title).click()
    await p.goto(base + '#/favorites')
    for (const name of ['Select', 'Select all', 'Add to folder']) await button(name).click()
    await p.getByRole('dialog').getByRole('textbox').fill('Portraits')
    await button('Save artwork').click()
    await p.locator('.parts [href$="view=folders"]').click()
    await p.locator('.folders a').filter({ hasText: 'Portraits' }).click()
    await expect(p).toHaveURL(/view=/)
    await p.reload()
    await button('Delete folder').click()
    await p.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
    await button('Undo').click()
    await expect(p.locator('.folders')).toContainText('Portraits')
    await p.goto(base + '#/collections/' + release.slug)
    await button('Save collection, ' + release.title).click()
    await button('Undo').click()
    await expect(button('Save collection, ' + release.title)).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    await p.locator('.within > .grid [id^="preview-"]').first().click()
    const tints = []
    for (const [i, id] of release.members.entries()) {
      if (i) await button('Next artwork').click()
      const w = gallery.works.find((w) => w.id === id)
      await expect(dialog.locator('h1')).toHaveText(w.title)
      await expect(dialog.locator('[data-act=jpg]')).toBeEnabled()
      tints.push(
        (
          await p
            .locator('.world')
            .evaluate((el) => getComputedStyle(el).getPropertyValue('--light'))
        ).trim(),
      )
      for (const name of ['Clean', 'Home', 'Lock'])
        await dialog.getByRole('button', { name, exact: true }).click()
      await dialog.locator('[data-act=device]').click()
      await p.locator('[data-act=device-ratios]').click()
      await p.locator('[role=option][data-value="ratio-16"]').click()
      await expect(dialog).toHaveAttribute('data-device', 'ratio-16')
      await expect(p.locator('.moon-popup')).toHaveCount(0)
      await dialog.locator('[data-crop]').press('=')
      await dialog.locator('[data-crop]').press('ArrowDown')
      await expect(p.getByLabel('Zoom', { exact: true })).toHaveValue('110')
      for (const [locator, jpg] of [
        [dialog.locator('[data-act=jpg]'), true],
        [dialog.locator('a[download]'), false],
      ]) {
        const [file] = await Promise.all([p.waitForEvent('download'), locator.click()])
        const bytes = await readFile(await file.path())
        if (jpg) assert.equal((await sharp(bytes).metadata()).format, 'jpeg')
        else assert.deepEqual(bytes, await readFile(join(app, 'public', w.variants.download.url)))
      }
    }
    assert.deepEqual(
      tints,
      release.members.map((id) => grade(gallery.works.find((w) => w.id === id))[1]),
    )
  } finally {
    await browser.close()
  }
}
await mkdir(reviewDir, { recursive: true })
await fixture(async (ctx) => {
  const s = await approved()
  await migrate(ctx, 'apply', await review(ctx))
  const api = await createApplication({ ...ctx.runtime, media: ctx.media }, () => {})
  const sites = []
  try {
    await api.listen(0, '127.0.0.1')
    sites.push(await origin(), await origin(await api.getUrl()))
    const bases = sites.map((s) => s.base)
    const results = []
    for (const engine of [chromium, firefox, webkit]) results.push(...(await match(engine, bases)))
    for (const [i, base] of bases.entries()) {
      await checkWeb(base, gallery, tag, join(app, 'public'), { catalogApi: i === 1 })
      await interact(base)
    }
    await writeFile(
      join(reviewDir, 'pairs.json'),
      JSON.stringify({ tag, digest: s.digest, results }),
    )
    assert.ok(results.every((r) => r.large / r.channels < 0.0005))
  } finally {
    for (const site of sites) await site.close()
    await api.close()
  }
})
