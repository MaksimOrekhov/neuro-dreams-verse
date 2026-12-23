import type { Frame } from './fit'

export function drawCrop(canvas: HTMLCanvasElement, image: HTMLImageElement, crop: Frame) {
  const { width, height, x, y } = crop
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas unavailable')
  context.drawImage(image, x, y, width, height, 0, 0, width, height)
}

export function encodeJpeg(canvas: HTMLCanvasElement) {
  const data = canvas.toDataURL('image/jpeg', 0.96)
  if (!data.startsWith('data:image/jpeg;base64,')) throw new Error('JPEG encoding failed')
  return data
}
