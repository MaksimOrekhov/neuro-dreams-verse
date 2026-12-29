import assert from 'node:assert/strict'

type Raster = { width: number; height: number; data: Uint8Array }
const premultiply = (color: number, alpha: number) => Math.round((color * alpha) / 255)

// Canvas readback and native PNG encoding may unpremultiply the same edge
// sample differently. Never permit a different stored color or coverage.
export function compareAvatarPixels(preview: Raster, png: Raster) {
  const { width, height, data } = preview
  assert.equal(png.width, width, 'width')
  assert.equal(png.height, height, 'height')
  assert.equal(data.length, width * height * 4, 'preview length')
  assert.equal(png.data.length, data.length, 'PNG length')
  let rounded = 0
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3]
    if (png.data[i + 3] !== alpha) assert.fail('Alpha mismatch at pixel ' + i / 4)
    let changed = false
    for (let j = i; j < i + 3; j++) {
      const a = data[j]
      const b = png.data[j]
      if (a === b) continue
      if (
        alpha === 0 ||
        alpha === 255 ||
        Math.abs(a - b) !== 1 ||
        premultiply(a, alpha) !== premultiply(b, alpha)
      )
        assert.fail(`RGB mismatch at byte ${j}: ${a} vs ${b}, alpha ${alpha}`)
      changed = true
    }
    if (changed) rounded++
  }
  return rounded
}
