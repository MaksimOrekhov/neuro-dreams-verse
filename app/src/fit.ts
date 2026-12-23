export type Size = { width: number; height: number }
export type Point = { x: number; y: number }
export type Frame = Point & Size & { zoom: number }
const clamp = (n: number, max: number) => Math.max(0, Math.min(n, max))

// Work in source pixels. The same integer rectangle drives preview and export.
export function frame(
  source: Size,
  ratio: number,
  zoom = 1,
  center: Point = { x: 0.5, y: 0.5 },
): Frame {
  zoom = Math.max(1, Math.min(3, zoom))
  const height = Math.max(1, Math.round(Math.min(source.height, source.width / ratio) / zoom))
  const width = Math.max(1, Math.round(Math.min(source.width, source.height * ratio) / zoom))
  return {
    width,
    height,
    zoom,
    x: clamp(Math.round(center.x * source.width - width / 2), source.width - width),
    y: clamp(Math.round(center.y * source.height - height / 2), source.height - height),
  }
}

export function gesture(points: Point[]) {
  const [a, b = a] = points
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, span: Math.hypot(a.x - b.x, a.y - b.y) }
}

// Keep the source pixel under the original pinch midpoint beneath the moving fingers.
export function move(
  source: Size,
  ratio: number,
  start: Frame,
  zoom: number,
  from: Point,
  to: Point,
) {
  const next = frame(source, ratio, zoom)
  next.x = clamp(
    Math.round(start.x + from.x * start.width - to.x * next.width),
    source.width - next.width,
  )
  next.y = clamp(
    Math.round(start.y + from.y * start.height - to.y * next.height),
    source.height - next.height,
  )
  return next
}

// Normalize each axis separately because derivative dimensions are rounded.
export function project(crop: Frame, original: Size, target: Size) {
  return {
    x: (crop.x / original.width) * target.width,
    y: (crop.y / original.height) * target.height,
    width: (crop.width / original.width) * target.width,
    height: (crop.height / original.height) * target.height,
  }
}

export function initialFrame(size: Size, ratio: number, portrait: string) {
  const [x, y] = portrait.split(' ').map((value) => parseFloat(value) / 100)
  const crop = frame(size, ratio)
  return frame(size, ratio, 1, { x, y: y + (0.14 * crop.height) / size.height })
}

export function displaySize(css: Size, dpr: number) {
  const scale = Math.min(2, dpr, 1680 / Math.max(1, css.width, css.height))
  return {
    width: Math.max(1, Math.round(css.width * scale)),
    height: Math.max(1, Math.round(css.height * scale)),
  }
}
