import test from 'node:test'
import assert from 'node:assert/strict'
import { reactive } from 'vue'
import { buildCatalog } from '../src/catalog.ts'
import { publicCatalog } from '../src/content/publicCatalog.ts'
import editions from '../src/content/published.json' with { type: 'json' }
import {
  fitSize,
  History,
  initial,
  pan,
  sessionHistory,
  zoom,
} from '../src/moonlight/avatar/model.ts'

const work = { portrait: '47% 36%', landscape: '50% 6%', size: { width: 1440, height: 2176 } }
const checkBounds = (work, crop) => {
  assert.ok(Object.values(crop).every(Number.isInteger))
  assert.ok(crop.zoom >= 100 && crop.zoom <= 300)
  assert.equal(crop.width, crop.height)
  assert.ok(crop.width > 0 && crop.x >= 0 && crop.y >= 0)
  assert.ok(crop.x + crop.width <= work.size.width && crop.y + crop.height <= work.size.height)
}

test('Creative Atelier combines both focus points in original pixels and starts without a frame', () => {
  const draft = initial(work)
  assert.deepEqual(draft.crop, { x: 289, y: 9, width: 818, height: 818, zoom: 176 })
  assert.equal(draft.style.frame, 'Original')
  assert.equal(draft.style.shape, 'circle')
  assert.equal(draft.size, 512)
  assert.equal(draft.social, false)
  const low = initial({ ...work, portrait: '100% 100%', landscape: '100% 100%' }).crop
  assert.equal(low.zoom, 125)
  assert.equal(low.x + low.width, work.size.width)
  assert.equal(low.y + low.height, work.size.height)
})

test('all public Mobile artworks keep a square inside the original at every zoom step', () => {
  for (const artwork of buildCatalog(publicCatalog(editions)).artworks) {
    const { crop } = initial(artwork)
    checkBounds(artwork, crop)
    for (let z = 99; z <= 301; z++) {
      const next = zoom(artwork, crop, z)
      checkBounds(artwork, next)
      checkBounds(artwork, pan(artwork, next, -100000, 100000))
      checkBounds(artwork, pan(artwork, next, 100000, -100000))
    }
  }
})

test('pinch keeps the source pixel under its moving midpoint and pan follows the artwork', () => {
  const { crop } = initial(work)
  const a = { x: 0.62, y: 0.7 }
  const b = { x: 0.5, y: 0.5 }
  const result = zoom(work, crop, 242, a, b)
  for (const axis of ['x', 'y']) {
    assert.ok(
      Math.abs(result[axis] + b[axis] * result.width - crop[axis] - a[axis] * crop.width) <= 0.5,
    )
  }
  assert.deepEqual(pan(work, result, 10, -1), { ...result, x: result.x - 10, y: result.y + 1 })
})

test('Fit 1024 expands at the same center, with explicit undo and no invented pixels', () => {
  const history = new History(initial(work))
  const before = zoom(work, initial(work).crop, 241, { x: 0.5, y: 0.5 })
  const centered = pan(work, before, 0, -600)
  history.update({ ...history.current, crop: centered })
  const after = fitSize(work, centered, 1024)
  assert.equal(after.zoom, 140)
  assert.ok(after.width >= 1024)
  for (const axis of ['x', 'y']) {
    assert.ok(Math.abs(after[axis] + after.width / 2 - centered[axis] - centered.width / 2) <= 0.5)
  }
  history.update({ ...history.current, crop: after, size: 1024 })
  assert.equal(history.current.size, 1024)
  history.undo()
  assert.deepEqual(history.current.crop, centered)
  assert.equal(history.current.size, 512)
  history.redo()
  assert.deepEqual(history.current.crop, after)
  const tiny = { ...work, size: { width: 452, height: 400 } }
  const small = new History(initial(tiny))
  assert.equal(small.current.size, 0)
  small.update({ ...small.current, crop: fitSize(tiny, small.current.crop, 256), size: 256 })
  assert.equal(small.current.size, 256)
  small.update({ ...small.current, crop: fitSize(tiny, small.current.crop, 1024), size: 1024 })
  assert.equal(small.current.size, 256)
})

test('one continuous gesture creates one undo, and only real changes discard redo', () => {
  const h = reactive(new History(initial(work)))
  const original = h.current
  h.begin()
  for (const percent of [210, 242, 260, 295, 300]) {
    h.update({ ...h.current, crop: zoom(work, h.current.crop, percent) })
  }
  h.end()
  assert.equal(h.current.size, 256)
  assert.equal(h.canUndo, true)
  h.undo()
  assert.deepEqual(h.current, original)
  assert.equal(h.canUndo, false)
  h.begin()
  h.update({ ...h.current, crop: zoom(work, original.crop, 300) })
  h.update({ ...h.current, crop: original.crop })
  h.end()
  assert.equal(h.current.size, 512)
  assert.equal(h.canRedo, true)
  h.update({ ...h.current, style: { ...h.current.style, shape: 'square' } })
  assert.equal(h.canRedo, false)
  h.undo()
  assert.deepEqual(h.current, original)
})

test('session drafts belong to one public record, stay bounded and do not retain other edits', () => {
  const published = buildCatalog(publicCatalog(editions)).artworks
  const [first, another] = published
  const h = sessionHistory(first, published)
  h.update({ ...h.current, social: true })
  assert.equal(sessionHistory({ ...first }, published), h)
  assert.equal(sessionHistory(another, published).current.social, false)
  const updated = structuredClone(first)
  updated.variants.download.version++
  assert.equal(sessionHistory(updated, [updated, another]).current.social, false)
  assert.equal(sessionHistory(first, published).current.social, false)
  for (let n = 0; n < 100; n++) h.update({ ...h.current, social: !h.current.social })
  let steps = 0
  while (h.canUndo) {
    h.undo()
    steps++
  }
  assert.equal(steps, 70)
})

test('returning a continuous zoom to its origin never accumulates rounded coordinates', () => {
  const h = new History(initial(work))
  const before = h.current
  h.begin()
  for (let n = 176; n <= 300; n++) h.update({ ...h.current, crop: zoom(work, h.gestureCrop, n) })
  for (let n = 299; n >= 176; n--) h.update({ ...h.current, crop: zoom(work, h.gestureCrop, n) })
  h.end()
  assert.deepEqual(h.current, before)
  assert.equal(h.canUndo, false)
})
