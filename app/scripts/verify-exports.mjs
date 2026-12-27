import { fileURLToPath } from 'node:url'
import { basename, join } from 'node:path'
import fs from 'node:fs'
import * as pw from '@playwright/test'
import { preview } from 'vite'
import { publicCatalog } from '../src/content/publicCatalog.ts'
import entries from '../src/content/published.json' with { type: 'json' }
import sharp from 'sharp'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

// Run from app/ after npm run build. Keep the report out of the public bundle.
const { works } = publicCatalog(entries)
const results = process.env.NDV_EXPORT_RESULTS || '.e2e-local/exports'
fs.mkdirSync(results, { recursive: true })
const models = JSON.parse(fs.readFileSync('public/devices.json'))
assert.equal(models.length, 154)
// Manually marked eye positions for the reviewed portraits, keyed by immutable
// publication ID. Future publications still get complete pixel and size checks.
const eyes = new Map(
  [
    [0.49, 0.158],
    [0.51, 0.225],
    [0.7, 0.258],
    [0.5, 0.369],
    [0.57, 0.3],
    [0.49, 0.125],
    [0.49, 0.187],
    [0.5, 0.19],
    [0.5, 0.266],
    [0.34, 0.315],
    [0.31, 0.25],
    [0.5, 0.218],
  ].map((point, index) => [10002 + index, point]),
)
const sha = (buf) => createHash('sha256').update(buf).digest('hex')
const round = (n) => Math.round(n * 1000) / 1000

// Derive the visible source rectangle from the browser's image geometry, not
// from the app's crop code. Downsample both files identically before comparing.
async function compare(file, original, source, view) {
  const size = await sharp(file).metadata()
  assert.equal(size.format, 'jpeg')
  const { width, height } = size
  assert.deepEqual([width, height], view.size)
  assert.ok(width <= source.width && height <= source.height)
  assert.ok(Math.abs(width / height - view.ratio) < 0.0007, 'Preview and file aspect ratios')
  const left = Math.max(0, Math.round(view.x * source.width))
  const top = Math.max(0, Math.round(view.y * source.height))
  const crop = {
    left,
    top,
    width: Math.min(source.width - left, Math.round(view.w * source.width)),
    height: Math.min(source.height - top, Math.round(view.h * source.height)),
  }
  assert.ok(crop.width >= width - 1 && crop.height >= height - 1, 'No upscaling')
  // Decode before resizing. JPEG and WebP use different reduced-resolution
  // decoders and would otherwise resample on different grids.
  const thumb = async (image) => {
    const { data, info } = await image.removeAlpha().raw().toBuffer({ resolveWithObject: true })
    return sharp(data, { raw: info }).resize(72, 128, { fit: 'fill' }).raw().toBuffer()
  }
  const [expected, actual] = await Promise.all([
    thumb(sharp(original).extract(crop)),
    thumb(sharp(file)),
  ])
  let sum = 0
  for (let i = 0; i < actual.length; i++) sum += Math.abs(expected[i] - actual[i])
  const mae = round(sum / actual.length)
  assert.ok(mae < 4, 'JPG vs. original within visible crop, mean RGB error ' + mae)
  return { width, height, crop, mae, bytes: file.length }
}

function inspect(mark) {
  const [x, y] = mark || [0.5, 0.5]
  const box = (s) => document.querySelector(s)?.getBoundingClientRect()
  const photo = box('.phone img.current')
  const frame = box('.phone')
  const clock = box('.phone .clock')
  const status = box('.phone .status')
  const shortcuts = box('.phone .shortcuts')
  const eye = photo.y + photo.height * y,
    face = photo.x + photo.width * x
  const size = document.querySelector('[data-jpg-size]').textContent.split(' × ').map(Number)
  return {
    marked: !!mark,
    id: document.querySelector('.editor').dataset.device,
    faceInFrame:
      face >= frame.left && face <= frame.right && eye >= frame.top && eye <= frame.bottom,
    clearance: clock ? Math.max(clock.top - eye, eye - clock.bottom) : null,
    clockCenter: clock ? ((clock.top + clock.bottom) / 2 - frame.y) / frame.height : null,
    statusClear: clock ? status.bottom < clock.top && clock.bottom < shortcuts.top : null,
    ratio: frame.width / frame.height,
    size,
    x: (frame.x - photo.x) / photo.width,
    y: (frame.y - photo.y) / photo.height,
    w: frame.width / photo.width,
    h: frame.height / photo.height,
    label: document.querySelector('[data-act=jpg]').innerText,
  }
}
function checkLock(view) {
  if (view.marked) assert.ok(view.faceInFrame, 'Face outside preview')
  assert.ok(view.clockCenter > 0 && view.clockCenter < 0.16, 'Clock must start at the top')
  assert.ok(view.statusClear, 'Status or shortcut collision')
  if (view.marked) assert.ok(view.clearance > 0, 'Eyes obscured by default clock')
  assert.ok(view.label.includes(view.size.join(' × ')), 'Download label matches file')
}
function checkSize(view, source, ratio, target) {
  const w = Math.round(Math.min(source.width, source.height * ratio))
  const h = Math.round(Math.min(source.height, source.width / ratio))
  const expected =
    target && target.width <= w && target.height <= h ? [target.width, target.height] : [w, h]
  assert.deepEqual(view.size, expected)
  assert.ok(Math.abs(view.ratio - ratio) < 0.0012, 'Profile vs. frame ' + view.id)
}

async function run(engine, base) {
  const standard = engine === 'firefox-default'
  const client = standard ? 'firefox' : engine
  const b = await pw[client].launch(
    engine === 'firefox'
      ? {
          firefoxUserPrefs: {
            'browser.download.viewableInternally.enabledTypes': 'avif,jxl',
          },
        }
      : engine === 'chromium'
        ? { executablePath: process.env.LOCAL_CHROMIUM }
        : {},
  )
  const openPage = () =>
    b.newPage({
      viewport: { width: 390, height: 844 },
      acceptDownloads: true,
      reducedMotion: 'reduce',
    })
  let p = await openPage()
  const errors = [],
    rows = [],
    profiles = []
  p.setDefaultTimeout(16000)
  p.on('pageerror', (e) => errors.push(e.message))
  const click = (key) =>
    p
      .locator('[data-act=' + key + ']')
      .first()
      .click({ noWaitAfter: true })
  const choose = async (id) => {
    await p.locator('[data-act=device]').evaluate((el) => el.click())
    await p.locator('[role=option][data-value="' + id + '"]').evaluate((el) => el.click())
    await p.locator('.editor[data-device="' + id + '"]').waitFor()
    await p.locator('.moon-popup').waitFor({ state: 'detached' })
  }
  const download = async (key, name) => {
    const viewer = standard
      ? p
          .context()
          .waitForEvent('page', { timeout: 8000 })
          .catch(() => null)
      : null
    const event = p.waitForEvent('download', { timeout: standard ? 1700 : 8500 }).catch(() => null)
    await click(key)
    const file = await event
    if (!file && viewer) {
      // Firefox may save the file locally and open the downloaded WebP in its own tab.
      const tab = await viewer
      if (tab) {
        try {
          await tab.waitForURL(/^file:/, { timeout: 6000 })
          const path = fileURLToPath(tab.url())
          assert.match(path, /[\\/]playwright-artifacts-[^\\/]+[\\/][^\\/]+\.webp$/i)
          assert.equal(basename(path).replace(/ ?\(\d+\)\.webp$/i, '.webp'), name + '.webp')
          return fs.readFileSync(path)
        } finally {
          await tab.close()
        }
      }
    }
    if (!file) return null
    assert.equal(file.suggestedFilename(), name + '.' + key)
    const result = fs.readFileSync(await file.path())
    await file.delete()
    return result
  }
  const report = () =>
    fs.writeFileSync(
      join(results, 'export-' + engine + '.json'),
      JSON.stringify(
        {
          engine,
          browser: b.version(),
          rows,
          profiles,
          errors,
        },
        null,
        2,
      ),
    )
  try {
    for (const [i, w] of works.entries()) {
      if (standard && i) {
        await p.close()
        p = await openPage()
        p.setDefaultTimeout(16000)
        p.on('pageerror', (e) => errors.push(e.message))
      }
      await p.goto(base + '#/preview/' + w.slug)
      await p.locator('.phone[data-shared="' + w.slug + '"][aria-busy=false] img.current').waitFor()
      await p.evaluate(() => document.fonts.ready)
      await p.locator('[data-act=jpg]:enabled').waitFor()
      const source = w.variants.download
      const original = fs.readFileSync('public/' + source.url)
      const heights = [],
        hashes = [],
        metadata = [],
        samples = []
      const view = () => p.evaluate(inspect, eyes.get(w.id))
      if (!standard) {
        await click('lock')
        await click('reset')
        for (const format of [19.5, 20, 16, 18, 'original']) {
          await choose(format === 'original' ? 'original' : 'ratio-' + format)
          const state = await view()
          checkLock(state)
          checkSize(
            state,
            source,
            format === 'original' ? source.width / source.height : 9 / format,
          )
          heights.push({ format, ...state })
        }
        await choose('ratio-19.5')
        await click('reset')
        for (const action of ['lock', 'home', 'clean']) {
          await click(action)
          const state = await view()
          const file = await download('jpg', w.title)
          assert.ok(file, engine + ' ' + action + ' JPG missing')
          const sample = await compare(file, original, source, state)
          hashes.push(sha(file))
          metadata.push([sample.width, sample.height, file.length])
          samples.push({ action, ...sample })
        }
        assert.equal(
          new Set(hashes).size,
          1,
          'Clock, icons and frame must leave no trace in the file',
        )
        await p.locator('input[aria-label=Zoom]').fill('150')
        const frame = await p.locator('.phone').boundingBox()
        await p.mouse.move(frame.x + frame.width * 0.55, frame.y + frame.height * 0.54)
        await p.mouse.down()
        await p.mouse.move(frame.x + frame.width * 0.38, frame.y + frame.height * 0.61, {
          steps: 5,
        })
        await p.mouse.up()
        const state = await view()
        const moved = await download('jpg', w.title)
        const crop = await compare(moved, original, source, state)
        assert.ok(crop.width < metadata[0][0] && crop.height < metadata[0][1])
        metadata.push([crop.width, crop.height, moved.length])
        samples.push({ action: 'move', ...crop })
      }
      const webp = await download('webp', w.title)
      assert.ok(webp, 'Original WebP missing')
      if (webp) assert.ok(original.equals(webp))
      rows.push({
        slug: w.slug,
        originalBytes: original.length,
        webp: !!webp,
        channel: standard ? 'Firefox default · download or locally opened file' : 'download',
        cleanJpeg: new Set(hashes).size === 1,
        hash: hashes[0],
        metadata,
        heights,
        samples,
      })
    }
    if (!standard) {
      const w = works.find((w) => w.slug === 'pearl-orbit') ?? works[0],
        source = w.variants.download
      const original = fs.readFileSync('public/' + source.url)
      await p.goto(base + '#/preview/' + w.slug)
      await p.locator('.phone[data-shared="' + w.slug + '"][aria-busy=false] img.current').waitFor()
      await click('lock')
      await click('reset')
      await p.evaluate(() => document.fonts.ready)
      for (const model of models) {
        await choose(model.id)
        const state = await p.evaluate(inspect, eyes.get(w.id))
        checkLock(state)
        checkSize(state, source, model.width / model.height, model)
        const t = performance.now()
        const file = await download('jpg', w.title)
        const ms = round(performance.now() - t)
        assert.ok(file, model.id + ' JPG missing')
        const sample = await compare(file, original, source, state)
        profiles.push({
          id: model.id,
          slug: w.slug,
          requested: [model.width, model.height],
          frameRatio: state.ratio,
          ms,
          ...sample,
        })
        if (profiles.length % 20 === 0) {
          console.log(engine, profiles.length, 'profiles')
          report()
        }
      }
      assert.equal(profiles.length, models.length)
    }
    assert.deepEqual(errors, [])
  } catch (error) {
    errors.push(
      String(error),
      'Failed at ' +
        p.url() +
        ' profile ' +
        (await p
          .locator('.editor')
          .getAttribute('data-device', { timeout: 500 })
          .catch(() => null)),
    )
    throw error
  } finally {
    console.log(
      engine,
      rows.length,
      'webp',
      rows.filter((r) => r.webp).length,
      'profiles',
      profiles.length,
      'unsafe',
      rows.flatMap((r) => r.heights.filter((h) => h.marked && (!h.faceInFrame || h.clearance < 0)))
        .length,
      errors,
    )
    report()
    await b.close()
  }
}
const engines = process.argv.slice(2)
const server = await preview({
  configFile: false,
  build: { outDir: process.env.NDV_EXPORT_DIST ?? 'dist' },
  base: '/neuro-dreams-verse/',
  preview: { host: '127.0.0.1', port: 45576, strictPort: true },
})
try {
  const base = server.resolvedUrls.local[0]
  for (const engine of engines.length
    ? engines
    : ['chromium', 'firefox', 'webkit', 'firefox-default'])
    await run(engine, base)
} finally {
  await server.close()
}
