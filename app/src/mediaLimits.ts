import { frame, type Size } from './fit.ts'

export const limits = { master: 48_000_000, download: 16_000_000, output: 12_000_000, edge: 8192 }
export const ratios = [19.5, 20, 16, 18]

export function cropViolation({ width, height }: Size) {
  if (Math.max(width, height) > limits.edge) return 'JPEG side exceeds ' + limits.edge + ' px'
  if (width * height > limits.output) return 'JPEG exceeds ' + limits.output + ' pixels'
}

function violation(size: Size) {
  if (size.width * size.height > limits.download)
    return 'Original too large (maximum ' + limits.download + ' pixels)'
  for (const tall of ratios) {
    const crop = frame(size, 9 / tall)
    const reason = cropViolation(crop)
    if (reason) return '9:' + tall + ' crop ' + crop.width + ' × ' + crop.height + ' — ' + reason
  }
}

export function checkDownload(size: Size, work: string) {
  const reason = violation(size)
  if (reason)
    throw Error(
      'Invalid catalog: ' +
        work +
        ' Download ' +
        size.width +
        ' × ' +
        size.height +
        ' — ' +
        reason +
        '. Run npm run media with a new version to downsize the master.',
    )
}

// Search integer long edges. Validate rounded sizes using the same 1× frames as the viewer.
export function downloadSize(source: Size) {
  const longest = Math.max(source.width, source.height)
  function scaled(edge: number) {
    return {
      width: Math.max(1, Math.round((source.width * edge) / longest)),
      height: Math.max(1, Math.round((source.height * edge) / longest)),
    }
  }
  let low = 1,
    high = longest
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (violation(scaled(mid))) high = mid - 1
    else low = mid
  }
  return scaled(low)
}
