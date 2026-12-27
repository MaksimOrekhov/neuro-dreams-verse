import { test } from 'node:test'
import assert from 'node:assert/strict'
import devices from '../public/devices.json' with { type: 'json' }
import history from '../src/content/published.json' with { type: 'json' }
import { publicCatalog } from '../src/content/publicCatalog.ts'
import { initialFrame, move, picture, topClock } from '../src/moonlight/crop.ts'
import { cropViolation } from '../src/mediaLimits.ts'
import { renderJpeg } from '../src/export.ts'

test('all reviewed phone screens retain physical pixel sizes, provenance and distinct foldable displays', () => {
  assert.equal(devices.length, 154)
  assert.equal(new Set(devices.map((d) => d.id)).size, 154)
  const pairs = new Map()
  for (const { width, height, id, name, brand, ratio, type, display, source } of devices) {
    assert.ok(id && name && brand)
    assert.equal(new URL(source).protocol, 'https:')
    assert.ok([width, height].every((n) => Number.isSafeInteger(n) && n > 0 && n <= 16384))
    assert.equal(width / height, ratio)
    assert.ok(ratio >= 1 / 3 && ratio <= 3)
    if (type === 'foldable') {
      const model = brand + ' ' + name
      pairs.set(model, [...(pairs.get(model) ?? []), display])
    } else assert.equal(type, 'phone')
  }
  assert.equal(pairs.size, 11)
  for (const displays of pairs.values()) assert.deepEqual(displays.sort(), ['Cover', 'Inner'])
})

test('portrait focus stays below the top clock on wide foldables', () => {
  const work = { width: 1440, height: 2176, portrait: '47% 36%', landscape: '50% 6%' }
  for (const { ratio } of devices) {
    const frame = initialFrame(work, ratio)
    const eye = (work.height * 0.19 - frame.y) / frame.height
    assert.ok(topClock(work) < 0.16)
    assert.ok(eye > topClock(work) + 0.06)
  }
})

test('profile, zoom and pan use the largest available crop without upscaling', () => {
  const a = { x: 0.2, y: 0.8 },
    b = { x: 0.9, y: 0.1 }
  for (const item of publicCatalog(history).works) {
    const work = { ...item, ...item.variants.download }
    for (const device of devices) {
      const frame = initialFrame(work, device.ratio)
      for (const actual of [frame, move(work, device.ratio, frame, 230, a, b)]) {
        const { crop, output } = picture(actual, device)
        assert.equal(cropViolation(output), undefined)
        assert.ok(crop.width >= output.width && crop.height >= output.height)
        assert.ok(crop.x >= 0 && crop.y >= 0)
        assert.ok(
          crop.x + crop.width <= work.width + 1e-6 && crop.y + crop.height <= work.height + 1e-6,
        )
        assert.ok(Math.abs(crop.width / crop.height - output.width / output.height) < 1e-8)
        const requested =
          device.width <= actual.width && device.height <= actual.height ? device : actual
        if (!cropViolation(requested))
          assert.deepEqual(output, { width: requested.width, height: requested.height })
      }
    }
  }
})

test('original ratio and custom exports stay within the production canvas budget', async () => {
  const source = { naturalWidth: 4000, naturalHeight: 4000 }
  const frame = { x: 0, y: 0, width: 4000, height: 4000, zoom: 100 }
  const { output } = picture(frame)
  assert.deepEqual(output, { width: 3464, height: 3464 })
  assert.equal(cropViolation(output), undefined)
  const crop = { ...frame, width: 120, height: 180 }
  for (const width of [121, 0, 119.5, NaN]) {
    await assert.rejects(
      renderJpeg(source, crop, undefined, { width, height: 180 }),
      /Unsupported crop/,
    )
  }
  await assert.rejects(renderJpeg(source, frame), /Unsupported crop/)
})
