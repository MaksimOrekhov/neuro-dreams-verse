import test from 'node:test'
import assert from 'node:assert/strict'
import { frame, gesture, move } from '../src/fit.ts'
const src = { width: 617, height: 617 },
  ratio = 9 / 19.5,
  mid = { x: 0.5, y: 0.5 }
const original = frame(src, ratio)
test('default fit is centered and never upscaled', () => {
  assert.deepEqual(original, { width: 285, height: 617, x: 166, y: 0, zoom: 1 })
  assert.equal(frame(src, 9 / 16).width, 347)
  assert.equal(frame(src, 9 / 20).width, 278)
})
test('pan and zoom cannot cross source boundaries', () => {
  for (const z of [-2, 1, 1.7, 3, 7])
    for (const x of [-10, 0, 0.4, 1, 10]) {
      const f = move(src, ratio, original, z, mid, { x, y: x })
      assert.ok(
        f.zoom >= 1 &&
          f.zoom <= 3 &&
          f.x >= 0 &&
          f.y >= 0 &&
          f.x + f.width <= 617 &&
          f.y + f.height <= 617,
      )
    }
})
test('pinching at an off-center point anchors the same pixel', () => {
  const a = gesture([
    { x: 0.125, y: 0.5 },
    { x: 0.375, y: 0.5 },
  ])
  const b = gesture([
    { x: 0, y: 0.5 },
    { x: 0.5, y: 0.5 },
  ])
  const f = move(src, ratio, original, b.span / a.span, a, b)
  assert.equal(f.zoom, 2)
  assert.ok(Math.abs(f.x + b.x * f.width - original.x - a.x * original.width) <= 0.5)
})
