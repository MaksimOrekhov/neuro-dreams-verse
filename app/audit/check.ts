import type { Wallpaper } from '../src/catalog'
import { loadVariant, decode, renderJpeg, drawCrop } from '../src/export'
import { initialFrame, move, type Frame } from '../src/fit'
import { ratios } from '../src/mediaLimits'
import { roles } from '../src/content/schema'

function sample(image: HTMLImageElement, crop?: Frame) {
  const el = document.createElement('canvas')
  el.width = 90
  el.height = 180
  const ctx = el.getContext('2d')!
  if (crop) ctx.drawImage(image, crop.x, crop.y, crop.width, crop.height, 0, 0, 90, 180)
  else ctx.drawImage(image, 0, 0, 90, 180)
  return pixels(el)
}
function pixels(el: HTMLCanvasElement) {
  const data = el.getContext('2d')!.getImageData(0, 0, el.width, el.height).data
  el.width = el.height = 0
  return data
}
function compare(a: Uint8ClampedArray, b: Uint8ClampedArray, limit: number) {
  let sum = 0,
    peak = 0
  const tiles = new Float64Array(162)
  for (let i = 0; i < a.length; i += 4) {
    const diff =
      (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])) / 3
    sum += diff
    const p = i / 4
    const tile = Math.floor(p / 900) * 9 + Math.floor((p % 90) / 10)
    tiles[tile] += diff / 100
    peak = Math.max(peak, tiles[tile])
  }
  const mean = (sum * 4) / a.length
  if (mean > limit || peak > limit * 5)
    throw Error('Pixel mismatch ' + mean.toFixed(2) + ' / ' + peak.toFixed(2))
  return mean
}

export async function audit(item: Wallpaper) {
  const images: HTMLImageElement[] = []
  const errors: string[] = []
  try {
    for (const role of roles) {
      try {
        images.push(await loadVariant(item.variants[role]))
      } catch (e) {
        errors.push(role + ' ' + String(e))
      }
    }
    if (errors.length) throw Error(errors.join(', '))
    const [, preview, original] = images
    let maxError = 0,
      maxPreview = 0
    for (const height of ratios) {
      const ratio = 9 / height
      const start = initialFrame(item.size, ratio, item.portrait)
      for (const crop of [
        start,
        move(item.size, ratio, start, 2.25, { x: 0.5, y: 0.5 }, { x: 0.62, y: 0.63 }),
      ]) {
        const jpg = await decode(await renderJpeg(original, crop))
        try {
          if (jpg.naturalWidth !== crop.width || jpg.naturalHeight !== crop.height)
            throw Error('Crop size mismatch')
          const actual = sample(jpg)
          maxError = Math.max(maxError, compare(actual, sample(original, crop), 5))
          const canvas = document.createElement('canvas')
          drawCrop(canvas, preview, crop, item.size, { width: 90, height: 180 })
          maxPreview = Math.max(maxPreview, compare(actual, pixels(canvas), 12))
        } finally {
          jpg.removeAttribute('src')
        }
      }
    }
    return '3 WebPs + 8 JPGs · max MAE ' + maxError.toFixed(2) + ' / ' + maxPreview.toFixed(2)
  } finally {
    for (const image of images) image.removeAttribute('src')
  }
}
