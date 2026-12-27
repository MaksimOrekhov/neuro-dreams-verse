import type { Frame, Size } from './fit'
import type { Variant } from './content/schema'
import { checkDownload, cropViolation } from './mediaLimits.ts'
import { project } from './fit.ts'

export function drawCrop(
  canvas: HTMLCanvasElement,
  image: HTMLImageElement,
  crop: Frame,
  original: Size,
  target: Size,
) {
  const rect = project(crop, original, { width: image.naturalWidth, height: image.naturalHeight })
  if (canvas.width !== target.width) canvas.width = target.width
  if (canvas.height !== target.height) canvas.height = target.height
  const ctx = canvas.getContext('2d')
  if (!ctx || ctx.isContextLost?.()) throw Error('Canvas unavailable')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, rect.x, rect.y, rect.width, rect.height, 0, 0, target.width, target.height)
}

export async function decode(blob: Blob, signal?: AbortSignal) {
  const url = URL.createObjectURL(blob)
  const image = new Image()
  const cancel = () => image.removeAttribute('src')
  try {
    signal?.throwIfAborted()
    signal?.addEventListener('abort', cancel)
    image.src = url
    await image.decode()
    signal?.throwIfAborted()
    return image
  } finally {
    signal?.removeEventListener('abort', cancel)
    URL.revokeObjectURL(url)
  }
}

async function fetchWebp(file: Variant, signal?: AbortSignal) {
  const response = await fetch(file.url, { signal })
  if (!response.ok) throw Error('File unavailable')
  const blob = await response.blob()
  const header = String.fromCharCode(...new Uint8Array(await blob.slice(0, 16).arrayBuffer()))
  if (
    blob.size !== file.bytes ||
    file.format !== 'webp' ||
    !header.startsWith('RIFF') ||
    header.slice(8) !== 'WEBPVP8 '
  )
    throw Error('WebP metadata mismatch')
  return blob
}

async function verifiedImage(blob: Blob, file: Variant, signal?: AbortSignal) {
  const img = await decode(blob, signal)
  if (img.naturalWidth !== file.width || img.naturalHeight !== file.height)
    throw Error('Dimensions mismatch')
  return img
}

export async function loadVariant(file: Variant, signal?: AbortSignal) {
  return verifiedImage(await fetchWebp(file, signal), file, signal)
}

export async function originalFile(file: Variant, signal: AbortSignal) {
  const blob = await fetchWebp(file, signal)
  const img = await verifiedImage(blob, file, signal)
  img.removeAttribute('src')
  return blob
}

export function saveFile(blob: Blob, name: string) {
  const a = document.createElement('a')
  const url = URL.createObjectURL(blob)
  try {
    a.href = url
    a.download = name
    a.click()
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}

export function encodeJpeg(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob?.type === 'image/jpeg' && blob.size) resolve(blob)
        else reject(Error('JPEG encoding failed'))
      },
      'image/jpeg',
      0.96,
    )
  })
}

export async function renderJpeg(
  image: HTMLImageElement,
  crop: Frame,
  signal?: AbortSignal,
  output: Size = crop,
) {
  signal?.throwIfAborted()
  const { naturalWidth: width, naturalHeight: height } = image
  if (
    cropViolation(output) ||
    ![output.width, output.height].every((n) => Number.isSafeInteger(n) && n > 0) ||
    ![crop.x, crop.y, crop.width, crop.height].every(Number.isFinite) ||
    crop.width < output.width ||
    crop.height < output.height ||
    crop.x < 0 ||
    crop.y < 0 ||
    crop.x + crop.width > width + 1e-6 ||
    crop.y + crop.height > height + 1e-6
  )
    throw Error('Unsupported crop')
  const canvas = document.createElement('canvas')
  const release = () => {
    canvas.width = canvas.height = 0
  }
  signal?.addEventListener('abort', release)
  try {
    drawCrop(canvas, image, crop, { width, height }, output)
    const blob = await encodeJpeg(canvas)
    signal?.throwIfAborted()
    return blob
  } finally {
    signal?.removeEventListener('abort', release)
    release()
  }
}

export async function exportJpeg(
  file: Variant,
  crop: Frame,
  signal: AbortSignal,
  output: Size = crop,
) {
  checkDownload(file, file.url)
  const image = await loadVariant(file, signal)
  try {
    return await renderJpeg(image, crop, signal, output)
  } finally {
    image.removeAttribute('src')
  }
}
