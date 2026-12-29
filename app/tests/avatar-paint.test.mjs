import test from 'node:test'
import assert from 'node:assert/strict'
import { paint, encodePng, releaseFrames } from '../src/moonlight/avatar/paint.ts'

const image = { naturalWidth: 1408, naturalHeight: 2176 }
const crop = { x: 64, y: 272, width: 1024, height: 1024, zoom: 138 }
const style = {
  frame: 'Original',
  shape: 'circle',
  opacity: 100,
  thickness: 48,
  glow: 40,
  color: null,
}
const palette = ['#9edbff', '#367fe3', '#0b1320']
const png = new Blob(['pixels'], { type: 'image/png' })

function surface() {
  const ops = []
  const context = Object.fromEntries(
    ['clearRect', 'save', 'beginPath', 'arc', 'roundRect', 'clip', 'drawImage', 'restore'].map(
      (name) => [name, (...args) => ops.push([name, ...args])],
    ),
  )
  return {
    ops,
    context,
    getContext: () => context,
    toBlob(cb, format) {
      assert.equal(format, 'image/png')
      cb(png)
    },
  }
}

test('avatar mask only clips circle and rounded outputs, never a social square', () => {
  for (const [shape, social, mask] of [
    ['circle', false, ['arc', 256, 256, 256, 0, Math.PI * 2]],
    ['round', false, ['roundRect', 0, 0, 512, 512, 0.23 * 512]],
    ['square', false, null],
    ['circle', true, null],
    ['round', true, null],
  ]) {
    const canvas = surface()
    paint(canvas, image, crop, { ...style, shape }, palette, 512, social)
    assert.deepEqual(canvas.ops, [
      ['clearRect', 0, 0, 512, 512],
      ['save'],
      ...(mask ? [['beginPath'], mask, ['clip']] : []),
      ['drawImage', image, 64, 272, 1024, 1024, 0, 0, 512, 512],
      ['restore'],
    ])
  }
})

test('avatar exporter accepts only native PNG sizes and a successful current paint', async () => {
  const canvas = surface()
  await assert.rejects(encodePng(canvas))
  for (const size of [256, 512, 1024]) {
    paint(canvas, image, crop, style, palette, size)
    assert.equal(await encodePng(canvas), png)
    assert.equal(await encodePng(canvas), png)
  }
  paint(canvas, image, { ...crop, width: 511, height: 511 }, style, palette, 512)
  await assert.rejects(encodePng(canvas))
  paint(canvas, image, crop, style, palette, 128)
  await assert.rejects(encodePng(canvas))
  for (const patch of [
    { x: -1 },
    { x: 500 },
    { y: Infinity },
    { y: 2000 },
    { width: 0 },
    { height: 512 },
  ]) {
    paint(canvas, image, crop, style, palette, 256)
    assert.throws(() => paint(canvas, image, { ...crop, ...patch }, style, palette, 256))
    await assert.rejects(encodePng(canvas))
  }
})

test('avatar rendering and encoding recover from failed allocations, CORS errors and invalid PNGs', async () => {
  const canvas = surface()
  assert.throws(() => paint({ getContext: () => null }, image, crop, style, palette, 256))
  const tainted = surface()
  tainted.context.drawImage = () => {
    throw new DOMException('Unavailable', 'SecurityError')
  }
  assert.throws(() => paint(tainted, image, crop, style, palette, 256), { name: 'SecurityError' })
  assert.deepEqual(tainted.ops.at(-1), ['restore'])
  paint(canvas, image, crop, style, palette, 256)
  const retry = canvas.toBlob
  for (const result of [
    null,
    new Blob([], { type: 'image/png' }),
    new Blob(['jpeg'], { type: 'image/jpeg' }),
  ]) {
    canvas.toBlob = (cb) => cb(result)
    await assert.rejects(encodePng(canvas))
  }
  canvas.toBlob = () => {
    throw new DOMException('Tainted', 'SecurityError')
  }
  await assert.rejects(encodePng(canvas), { name: 'SecurityError' })
  canvas.toBlob = retry
  assert.equal(await encodePng(canvas), png)
  canvas.context.isContextLost = () => true
  await assert.rejects(encodePng(canvas))
})

test('avatar encoding rejects stale pixels after a concurrent repaint or release', async () => {
  for (const repaint of [true, false]) {
    const canvas = surface()
    let complete
    canvas.toBlob = (cb) => {
      complete = cb
    }
    paint(canvas, image, crop, style, palette, 512)
    const pending = encodePng(canvas)
    if (repaint) paint(canvas, image, { ...crop, y: 100 }, style, palette, 512)
    else canvas.width = canvas.height = 0
    complete(png)
    await assert.rejects(pending)
  }
})

test('frame allocation failure clears the temporary backing store and blocks export', async (t) => {
  const plate = { getContext: () => null }
  const prior = globalThis.document
  globalThis.document = { createElement: () => plate }
  t.after(() => {
    releaseFrames()
    if (prior) globalThis.document = prior
    else delete globalThis.document
  })
  const canvas = surface()
  paint(canvas, image, crop, style, palette, 512)
  assert.throws(() => paint(canvas, image, crop, { ...style, frame: 'Royal' }, palette, 512))
  assert.equal(plate.width, 0)
  assert.equal(plate.height, 0)
  await assert.rejects(encodePng(canvas))
})

test('a restored but empty decoration canvas is never used again', (t) => {
  const plates = []
  const prior = globalThis.document
  const path = globalThis.Path2D
  globalThis.Path2D = class {
    roundRect() {}
  }
  globalThis.document = {
    createElement() {
      const layer = new EventTarget()
      const ctx = new Proxy(
        {},
        {
          get: (_, key) => (key === 'isContextLost' ? () => false : () => ({ addColorStop() {} })),
        },
      )
      layer.getContext = () => ctx
      plates.push(layer)
      return layer
    },
  }
  t.after(() => {
    releaseFrames()
    if (prior) globalThis.document = prior
    else delete globalThis.document
    if (path) globalThis.Path2D = path
    else delete globalThis.Path2D
  })
  const canvas = surface()
  const draw = () => paint(canvas, image, crop, { ...style, frame: 'Minimal' }, palette, 512)
  draw()
  draw()
  assert.equal(plates.length, 1)
  plates[0].dispatchEvent(new Event('contextlost'))
  plates[0].dispatchEvent(new Event('contextrestored'))
  draw()
  assert.equal(plates.length, 2)
  assert.equal(plates[0].width, 0)
})
