import type { Frame } from '../../fit.ts'
import { drawCrop } from '../../export.ts'
import { cropViolation } from '../../mediaLimits.ts'
import { drawFrame, type Style } from './frames.ts'

export { releaseFrames } from './frames.ts'

// Only the current, successfully rendered preview may be encoded. The editor's
// interactive working surface can be larger than the native crop.
const printable = new WeakMap<HTMLCanvasElement, { size: number }>()

export function paint(
  canvas: HTMLCanvasElement,
  image: HTMLImageElement,
  crop: Frame,
  style: Style,
  palette: readonly string[],
  size: number,
  social = false,
) {
  printable.delete(canvas)
  const width = image.naturalWidth
  const height = image.naturalHeight
  const target = { width: size, height: size }
  if (
    ![crop.x, crop.y, crop.width, crop.height, size, width, height].every(Number.isSafeInteger) ||
    crop.width !== crop.height ||
    crop.width <= 0 ||
    crop.x < 0 ||
    crop.y < 0 ||
    crop.x + crop.width > width ||
    crop.y + crop.height > height ||
    size <= 0 ||
    size > 1024 ||
    cropViolation(target)
  )
    throw Error('Unsupported avatar crop')
  if (canvas.width !== size) canvas.width = size
  if (canvas.height !== size) canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx || ctx.isContextLost?.()) throw Error('Canvas unavailable')
  ctx.clearRect(0, 0, size, size)
  ctx.save()
  try {
    ctx.imageSmoothingEnabled = true
    if (!social && style.shape !== 'square') {
      ctx.beginPath()
      if (style.shape === 'circle') ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2)
      else ctx.roundRect(0, 0, size, size, size * 0.23)
      ctx.clip()
    }
    drawCrop(canvas, image, crop, { width, height }, target)
    // Social apps supply their own circle. Keep the source in all four corners
    // and place the entire decoration within the inscribed circle.
    drawFrame(ctx, size, social ? { ...style, shape: 'circle' } : style, palette)
    if (ctx.isContextLost?.()) throw Error('Canvas lost')
    if (size <= crop.width && [256, 512, 1024].includes(size)) printable.set(canvas, { size })
  } finally {
    ctx.restore()
  }
}

export async function encodePng(canvas: HTMLCanvasElement) {
  const preview = printable.get(canvas)
  const context = canvas.getContext('2d')
  if (
    !preview ||
    canvas.width !== preview.size ||
    canvas.height !== preview.size ||
    !context ||
    context.isContextLost?.()
  )
    throw Error('Avatar export unavailable')
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (
        blob?.type === 'image/png' &&
        blob.size &&
        !context.isContextLost?.() &&
        printable.get(canvas) === preview &&
        canvas.width === preview.size &&
        canvas.height === preview.size
      )
        resolve(blob)
      else reject(Error('PNG encoding failed'))
    }, 'image/png')
  })
}
