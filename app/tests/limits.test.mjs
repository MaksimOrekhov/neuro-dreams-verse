import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'vite'
import sharp from 'sharp'
import config from '../vite.config.ts'
import { manifest } from '../src/content/manifest.ts'
import { checkDownload, cropViolation, downloadSize, ratios } from '../src/mediaLimits.ts'
import { frame } from '../src/fit.ts'
import { prepare } from '../scripts/prepare.mjs'

test('16 MP downloads are accepted, larger originals give an actionable error', () => {
  checkDownload({ width: 4000, height: 4000 }, 'demo')
  assert.throws(
    () => checkDownload({ width: 4001, height: 4000 }, 'demo'),
    /demo Download 4001 × 4000.*16000000.*npm run media/,
  )
})
test('JPEG area limit includes exactly 12 MP', () => {
  assert.equal(cropViolation({ width: 3000, height: 4000 }), undefined)
  assert.match(cropViolation({ width: 3000, height: 4001 }), /12000000/)
})
test('JPEG edge limit includes exactly 8192 on either axis', () => {
  for (const side of ['width', 'height']) {
    assert.equal(cropViolation({ width: 10, height: 10, [side]: 8192 }), undefined)
    assert.match(cropViolation({ width: 10, height: 10, [side]: 8193 }), /8192/)
  }
})
test('every generated size fits every 1× ratio without enlargement', () => {
  assert.deepEqual(ratios, [19.5, 20, 16, 18])
  for (const [width, height] of [
    [1440, 2176],
    [617, 617],
    [4000, 8500],
    [8000, 4000],
    [6000, 6000],
    [2500, 5000],
    [1080, 2340],
  ]) {
    const size = downloadSize({ width, height })
    assert.ok(size.width <= width && size.height <= height)
    if (width <= 1440) assert.deepEqual(size, { width, height })
    checkDownload(size, 'demo')
    for (const tall of ratios) assert.equal(cropViolation(frame(size, 9 / tall)), undefined)
  }
})
test('a large in-memory landscape master produces a safe smaller WebP', async () => {
  const input = await sharp({
    create: { width: 5200, height: 3200, channels: 3, background: 'black' },
  })
    .png()
    .toBuffer()
  const { download } = await prepare(input, 'large', 1)
  const { width, height } = await sharp(download.bytes).metadata()
  assert.ok(width < 5200 && height < 3200)
  assert.deepEqual({ width, height }, downloadSize({ width: 5200, height: 3200 }))
  checkDownload(download.variant, 'large')
})
test('the production Vite gate rejects even one incompatible ratio before writing files', async (t) => {
  const work = manifest.works[0]
  const original = work.variants.download
  t.after(() => {
    work.variants.download = original
  })
  // 9:19.5 fits, but 9:20 exceeds the JPEG area.
  work.variants.download = { ...original, width: 2340, height: 5200 }
  assert.equal(cropViolation(frame(work.variants.download, 9 / 19.5)), undefined)
  await assert.rejects(
    build({
      ...config,
      configFile: false,
      logLevel: 'silent',
      build: { ...config.build, write: false },
    }),
    /moonveil Download 2340 × 5200.*9:20.*12000000.*npm run media/,
  )
})
