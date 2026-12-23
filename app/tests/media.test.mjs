import test from 'node:test'
import assert from 'node:assert/strict'
import { stat } from 'node:fs/promises'
import sharp from 'sharp'
import { prepare } from '../scripts/prepare.mjs'
import { project, initialFrame, move, displaySize } from '../src/fit.ts'
import { encodeJpeg, drawCrop, exportJpeg } from '../src/export.ts'
import assets from '../src/content/holly-archer-v1.assets.ts'
import { manifest } from '../src/content/manifest.ts'

test('all physical derivatives decode and match dimensions, bytes and privacy contract', async () => {
  for (const variants of [...manifest.works.map((w) => w.variants), assets['holly-archer']]) {
    assert.equal(new Set(Object.values(variants).map((v) => v.width)).size, 3)
    for (const v of Object.values(variants)) {
      const img = sharp('public/' + v.url)
      const m = await img.metadata()
      assert.equal(m.width, v.width)
      assert.equal(m.height, v.height)
      assert.equal(m.format, v.format)
      assert.equal((await stat('public/' + v.url)).size, v.bytes)
      await img.raw().toBuffer()
      assert.equal(m.exif ?? m.xmp ?? m.iptc, undefined)
    }
  }
})

test('rotate from EXIF before scaling, strip private metadata, never upscale', async () => {
  const source = await sharp({
    create: { width: 520, height: 280, channels: 3, background: 'red' },
  })
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer()
  const files = await prepare(source, 'red', 2)
  for (const { bytes, variant } of Object.values(files)) {
    const m = await sharp(bytes).metadata()
    assert.equal(m.exif, undefined)
    assert.equal(m.orientation, undefined)
    assert.equal(m.space, 'srgb')
    assert.ok(m.width <= 280 && m.height <= 520)
    assert.equal(variant.bytes, bytes.length)
  }
  assert.equal(files.download.variant.height, 520)
  await assert.rejects(prepare(Buffer.from('invalid'), 'bad', 1))
})

test('composition survives rounded preview and display scaling in all orientations', () => {
  for (const [width, height] of [
    [1440, 2176],
    [1440, 3120],
    [617, 617],
    [4000, 1600],
  ]) {
    const original = { width, height }
    const preview = { width: Math.round(width * 0.371), height: Math.round(height * 0.371) }
    for (const tall of [16, 18, 19.5, 20]) {
      const ratio = 9 / tall
      const start = initialFrame(original, ratio, '62% 30%')
      for (const zoom of [1, 1.35, 2.25, 3]) {
        const crop = move(original, ratio, start, zoom, { x: 0.38, y: 0.52 }, { x: 0.56, y: 0.41 })
        const reduced = project(crop, original, preview)
        const back = project(reduced, preview, original)
        for (const field of ['x', 'y', 'width', 'height'])
          assert.ok(Math.abs(crop[field] - back[field]) < 1e-8)
        assert.ok(crop.width <= width && crop.height <= height)
      }
    }
  }
  assert.equal(initialFrame({ width: 1440, height: 2176 }, 9 / 19.5, '62% 30%').width, 1004)
  assert.equal(displaySize({ width: 200, height: 400 }, 4).height, 800)
})

test('fail safely on missing context, empty Blob, wrong format and unsafe allocations', async () => {
  const crop = { width: 1, height: 1, x: 0, y: 0 }
  assert.throws(() => drawCrop({ getContext: () => null }, {}, crop, crop, crop), /Canvas/)
  for (const blob of [
    null,
    new Blob([], { type: 'image/jpeg' }),
    new Blob(['x'], { type: 'image/png' }),
  ])
    await assert.rejects(encodeJpeg({ toBlob: (fn) => fn(blob) }), /JPEG/)
  await assert.rejects(
    exportJpeg({ width: 10000, height: 8000 }, crop, new AbortController().signal),
    /too large/,
  )
})
