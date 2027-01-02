import type { DesktopFile, DesktopWork } from '../../desktopContract'
import { decode } from '../../export'

export type Download = DesktopFile & { url: string; label: string }

export function downloadOptions(work: DesktopWork, url: (file: DesktopFile) => string) {
  const { qhd, fullHd, uhd } = work.downloads
  const option = (file: DesktopFile, name: string) => ({
    ...file,
    url: url(file),
    label: [file.width + ' × ' + file.height, name, file.format.toUpperCase()].join(' · '),
  })
  return [
    option(qhd, qhd.method === 'diffusion-premium' ? 'Premium QHD' : 'Original'),
    option(fullHd, 'Full HD'),
    ...(uhd ? [option(uhd, '4K upscaled')] : []),
  ]
}

// The exported object is always the verified source blob. No screen pixels or OS layers.
export async function desktopFile(file: Download, signal: AbortSignal) {
  const response = await fetch(file.url, { signal, redirect: 'error', cache: 'no-store' })
  if (!response.ok) throw Error('File unavailable')
  const blob = await response.blob()
  if (blob.size !== file.bytes) throw Error('File size mismatch')
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  const hash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
  if (hash !== file.sha256) throw Error('Unexpected image')
  const img = await decode(blob, signal)
  if (img.naturalWidth !== file.width || img.naturalHeight !== file.height)
    throw Error('Unexpected dimensions')
  return blob
}
