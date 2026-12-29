// Avatar Studio. Each setting creates an isolated transparent plate. Compositing
// it once keeps wire, stones and patina at the same opacity and avoids painting
// over the source when a frame is removed. All dimensions below are per mille.
export const names = [
  'Original',
  'Minimal',
  'Palette',
  'Moonlight',
  'Celestial',
  'Royal',
  'Crystal',
  'Gothic',
  'Laurel',
] as const
export type FrameName = (typeof names)[number]
export type Shape = 'circle' | 'round' | 'square'
export type Style = {
  frame: FrameName
  shape: Shape
  color: string | null
  thickness: number
  opacity: number
  glow: number
}
type Paint = string | CanvasGradient
type Pair = [number, number]
type Command = [] | Pair | [number, number, number, number, number, number]

// Keep one full-sized plate and all eight thumbnail variants during a drag.
// Bound the cache by pixels rather than count when scrubbing controls.
const pixelLimit = 4 * 1024 * 1024
const plates = new Map<string, HTMLCanvasElement>()
let pixels = 0

function discard(key: string, canvas: HTMLCanvasElement) {
  plates.delete(key)
  pixels -= canvas.width * canvas.height
  canvas.width = canvas.height = 0
}

export function releaseFrames() {
  for (const [key, canvas] of plates) discard(key, canvas)
}

const tau = Math.PI * 2
const clamp = (n: number) => Math.max(0, Math.min(1, n))
const hex = (s: string) => (s.length === 4 ? s.replace(/[^#]/g, (c) => c + c) : s)
function mix(a: string, b: string, t: number) {
  return (
    '#' +
    [1, 3, 5]
      .map((i) => {
        const x = parseInt(hex(a).slice(i, i + 2), 16),
          y = parseInt(hex(b).slice(i, i + 2), 16)
        return Math.round(x + (y - x) * t)
          .toString(16)
          .padStart(2, '0')
      })
      .join('')
  )
}
export function drawFrame(
  ctx: CanvasRenderingContext2D,
  size: number,
  opts: Style,
  palette: readonly string[],
) {
  const { frame, shape, color, thickness, glow, opacity } = opts
  if (frame === 'Original' || opacity <= 0) return
  const resolution = size > 512 ? 1024 : 512
  const key = JSON.stringify([frame, shape, color, thickness, glow, palette, resolution])
  let plate = plates.get(key)
  if (plate?.getContext('2d')?.isContextLost?.()) {
    discard(key, plate)
    plate = undefined
  }
  if (!plate) {
    for (const [old, canvas] of plates) {
      if (pixels + resolution ** 2 <= pixelLimit) break
      discard(old, canvas)
    }
    plate = document.createElement('canvas')
    try {
      plate.width = plate.height = resolution
      const layer = plate.getContext('2d')
      if (!layer || layer.isContextLost?.()) throw Error('Frame canvas unavailable')
      make(
        layer,
        resolution,
        frame,
        shape,
        color,
        clamp(thickness / 100),
        clamp(glow / 100),
        palette,
      )
      if (layer.isContextLost?.()) throw Error('Frame canvas lost')
      const canvas = plate
      canvas.addEventListener(
        'contextlost',
        () => {
          if (plates.get(key) === canvas) discard(key, canvas)
        },
        { once: true },
      )
      pixels += resolution ** 2
    } catch (error) {
      plate.width = plate.height = 0
      throw error
    }
  } else plates.delete(key)
  plates.set(key, plate)
  ctx.save()
  try {
    ctx.globalAlpha *= clamp(opacity / 100)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(plate, 0, 0, size, size)
  } finally {
    ctx.restore()
  }
}

function make(
  c: CanvasRenderingContext2D,
  size: number,
  style: Exclude<FrameName, 'Original'>,
  shape: Shape,
  color: string | null,
  weight: number,
  glow: number,
  palette: readonly string[],
) {
  const [ink = '#a4d5ff', light = '#5374be', night = '#0c1525'] = palette
  const gold = '#e6ae50',
    silver = '#dce1f9',
    white = '#ffffff'
  const tint =
    (color && hex(color)) ||
    {
      Minimal: '#fff9eb',
      Palette: ink,
      Royal: gold,
      Gothic: '#796b89',
      Laurel: '#cecd91',
      Celestial: '#ffdca0',
      Crystal: '#9de3ff',
      Moonlight: mix(ink, '#c7c3ff', 0.46),
    }[style] ||
    ink
  const pearl = mix(tint, white, 0.78)
  const metal = mix(tint, night, 0.58)
  const low = mix(tint, night, 0.82)
  const rim = 10 + weight * 46
  const scale = 0.65 + weight * 0.73
  const r = shape === 'circle' ? 500 : shape === 'round' ? 230 : 0
  const straight = 500 - r,
    arc = (Math.PI * r) / 2,
    step = 2 * straight + arc,
    perimeter = step * 4
  c.scale(size / 1000, size / 1000)
  c.translate(500, 500)
  c.lineJoin = 'round'
  c.lineCap = 'round'
  function contour(d: number) {
    const p = new Path2D()
    p.roundRect(-500 + d, -500 + d, 1000 - 2 * d, 1000 - 2 * d, Math.max(0, r - d))
    return p
  }
  c.clip(contour(0))

  // Position around an inset contour. 0 at north, 0.25 at east. The normal
  // stays continuous on rounded corners. Every eighth turn hits a corner.
  function at(t: number, d: number): Pair {
    const q = Math.floor(t * 4 + 0.5)
    const u = (4 * t - q) * step
    let x, y
    if (!r || Math.abs(u) <= straight) {
      x = r ? u : u * (1 - d / 500)
      y = d - 500
    } else {
      const a = (Math.abs(u) - straight) / r
      x = Math.sign(u) * (straight + (r - d) * Math.sin(a))
      y = -straight - (r - d) * Math.cos(a)
    }
    switch (((q % 4) + 4) % 4) {
      case 0:
        return [x, y]
      case 1:
        return [-y, x]
      case 2:
        return [-x, -y]
      default:
        return [y, -x]
    }
  }
  function grade(g: CanvasGradient, stops: string[]) {
    stops.forEach((v, i) => g.addColorStop(i / (stops.length - 1), v))
    return g
  }
  const linear = (colors: string[], angle = 0.7) => {
    const x = 470 * Math.cos(angle),
      y = 470 * Math.sin(angle)
    return grade(c.createLinearGradient(-x, -y, x, y), colors)
  }
  const around = (colors: string[], offset = 0) =>
    grade(c.createConicGradient(offset, 0, 0), colors)
  const metalwork = linear([tint, pearl, tint, metal, tint, pearl, tint, metal, pearl, tint], 1.05)
  function stroke(path: Path2D, col: Paint, width: number, alpha = 1) {
    c.globalAlpha = alpha
    c.lineWidth = width
    c.strokeStyle = col
    c.stroke(path)
    c.globalAlpha = 1
  }
  function fill(path: Path2D, col: Paint, alpha = 1) {
    c.globalAlpha = alpha
    c.fillStyle = col
    c.fill(path)
    c.globalAlpha = 1
  }
  const ring = (d: number, w: number, col: Paint, a = 1) => {
    if (!r) c.lineJoin = 'miter'
    stroke(contour(d), col, w, a)
    c.lineJoin = 'round'
  }
  function point(t: number, d: number, radius: number, col: Paint, a = 1) {
    const p = new Path2D()
    p.arc(...at(t, d), radius, 0, tau)
    fill(p, col, a)
  }
  function sweep(t: number, end: number, d: number, offset: number, w: number, col: Paint, a = 1) {
    const p = new Path2D()
    const n = Math.ceil(Math.abs(t - end) * 420)
    for (let i = 0; i <= n; i++)
      p.lineTo(...at(t + ((end - t) * i) / n, d + offset * Math.sin((i / n) * Math.PI)))
    stroke(p, col, w, a)
  }
  function flare(t: number, d: number, span: number, col = white, angle = 0) {
    const [x, y] = at(t, d)
    c.save()
    c.translate(x, y)
    c.rotate(angle)
    c.scale(span, span)
    const p = new Path2D('M0 -1Q.08 -.08 .75 0Q.08 .08 0 1Q-.08 .08 -.75 0Q-.08 -.08 0 -1Z')
    fill(p, col)
    c.restore()
  }
  function halo(t: number, d: number, rad: number, col: string, intensity = 1) {
    const [x, y] = at(t, d)
    const g = c.createRadialGradient(x, y, 0, x, y, rad)
    g.addColorStop(0, col)
    g.addColorStop(0.24, col + '89')
    g.addColorStop(1, col + '00')
    point(t, d, rad, g, intensity)
  }
  // Local x follows the bezel, y goes inward. Map control points before
  // drawing so one engraved motif works across all mask geometries.
  function motif(t: number, d: number, sx: number, sy: number) {
    return (x: number, y: number) => at(t + (x * sx) / perimeter, d + y * sy)
  }
  function figure(map: (x: number, y: number) => Pair, cmds: Command[]) {
    const p = new Path2D()
    for (const row of cmds) {
      if (!row.length) {
        p.closePath()
        continue
      }
      if (row.length === 2) p.moveTo(...map(...row))
      else p.bezierCurveTo(...map(row[0], row[1]), ...map(row[2], row[3]), ...map(row[4], row[5]))
    }
    return p
  }
  function polygon(points: Pair[], col: Paint, alpha = 1) {
    const p = new Path2D()
    points.forEach(([x, y]) => p.lineTo(x, y))
    p.closePath()
    fill(p, col, alpha)
    return p
  }
  function jewel(t: number, d: number, w: number, h: number, body: string, setting = tint) {
    const m = motif(t, d, w, h)
    const [a, b, e, f, o] = [
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0],
      [-0.18, 0.15],
    ].map(([x, y]) => m(x, y))
    const p = polygon([a, b, e, f], mix(body, night, 0.58))
    polygon([f, o, a], mix(body, white, 0.45))
    polygon([a, o, b], body)
    polygon([b, o, e], mix(body, night, 0.45))
    polygon([e, o, f], mix(body, white, 0.12))
    stroke(p, setting, 2.4 * scale)
    stroke(new Path2D('M' + f.join(' ') + 'L' + a.join(' ')), white, 1.35 * scale, 0.9)
  }
  // Soft inward bounce light leaves the middle of the image unmodified.
  if (glow) {
    const col = style === 'Moonlight' ? ink : tint
    const k = style === 'Moonlight' ? 1 : style === 'Minimal' ? 0.24 : 0.51
    for (let i = 0; i < 10; i++) ring(0, rim + 12 + i * 14, col, 0.14 * glow * k * (1 - i / 12))
  }

  if (style === 'Minimal') {
    const w = 3 + weight * 19
    ring(w * 0.5 + 4, w + 6, night, 0.46)
    ring(w * 0.5 + 4, w, tint)
    return
  }
  if (style === 'Palette') {
    const a = color || light
    const g = around([a, ink, pearl, tint, a, mix(a, night, 0.58), a], 0.31)
    const w = rim * 1.14
    ring(w * 0.5, w + 5, night, 0.57)
    ring(w * 0.5, w, g)
    ring(w - 2.5, 2, white, 0.35)
    return
  }
  if (style === 'Moonlight') {
    const bed = hex(color || light)
    const g = around([metal, tint, pearl, bed, night, bed, pearl, tint, metal], -0.1)
    ring(rim * 0.4, rim, g, 0.87)
    ring(rim * 0.58, 3.8 * scale, pearl)
    ring(5, 2.7 * scale, pearl, 0.66)
    for (const t of [0.4, 0.9]) {
      sweep(t - 0.21, t + 0.162, rim * 0.23, 25 * scale, 3.3 * scale, pearl, 0.93)
      sweep(t - 0.25, t + 0.122, rim * 0.3, 37 * scale, 1.8 * scale, tint, 0.9)
      const d = rim * 0.65 + 16 * scale
      halo(t, d, 159 * scale, bed, glow)
      halo(t, d, 80 * scale, pearl, 0.24 + glow * 0.67)
      flare(t, d, 45 * scale, white, Math.PI * 0.23)
      point(t + 0.031, 44 * scale, 5 * scale, pearl)
      flare(t + 0.055, 32 * scale, 14 * scale)
    }
    return
  }

  if (style === 'Celestial') {
    const depth = rim * 1.07
    const lapis = mix(night, color || light, 0.28)
    ring(depth * 0.5, depth + 6, night, 0.65)
    ring(depth * 0.5, depth, linear([night, lapis, night, lapis, night]), 0.93)
    ring(3, 5.5 * scale, metalwork)
    ring(depth, 3 * scale, metalwork)
    for (let i = 0; i < 36; i++) {
      const t = i / 36,
        d = depth * 0.51
      if (i % 9 === 0) continue
      if (i % 3 === 0) flare(t, d, depth * 0.53, pearl, t * tau)
      else point(t, d, depth * 0.095, tint)
    }
    for (const mid of [0, 0.5]) {
      for (const dir of [-1, 1]) {
        sweep(mid + 0.001 * dir, mid + 0.109 * dir, depth, 23 * scale, 2.1 * scale, tint)
        const t = mid + 0.054 * dir
        point(t, depth + 23 * scale, 7 * scale, low)
        flare(t, depth + 23 * scale, 18 * scale, pearl)
        point(mid + 0.033 * dir, depth + 12 * scale, 3.5 * scale, tint)
        point(mid + 0.078 * dir, depth + 9 * scale, 3.5 * scale, tint)
      }
    }
    for (const t of [0.25, 0.5, 0.75]) {
      const d = depth * 0.85
      halo(t, d, 62 * scale, lapis, 0.8)
      flare(t, d, 36 * scale, low, t * tau)
      flare(t, d, 31 * scale, tint, t * tau)
      flare(t, d, 19 * scale, pearl, Math.PI * 0.25)
    }
    // A waxing moon cupped around the four-pointed star of the brand seal.
    const d = depth * 0.7 + 25 * scale
    halo(0, d, 87 * scale, lapis, 0.87)
    const map = motif(0, d, 1.26 * scale, 1.14 * scale)
    const moon = figure(map, [
      [-42, -12],
      [-37, 45, 37, 45, 42, -12],
      [24, 18, -24, 18, -42, -12],
      [],
    ])
    stroke(moon, low, 5)
    fill(moon, linear([pearl, tint, pearl], -0.25))
    halo(0, d - 12 * scale, 42 * scale, tint, glow)
    flare(0, d - 13 * scale, 25 * scale, pearl)
    return
  }

  if (style === 'Royal') {
    const width = rim * 0.81
    const ruby = mix(color || light, night, 0.14)
    ring(width * 0.5, width + 5, '#1d0f0b', 0.77)
    ring(width * 0.5, width, metalwork)
    ring(width * 0.52, width * 0.38, metal, 0.82)
    ring(width * 0.52, width * 0.12, tint)
    ring(width, 2.7 * scale, pearl, 0.92)
    ring(width + 7 * scale, 2 * scale, tint)
    for (const mid of [0, 0.5]) {
      const s = (mid === 0 ? 0.81 : 1.04) * scale
      const base = Math.max(width * 0.75, 18 * s)
      for (const dir of [-1, 1]) {
        const m = motif(mid, base, s * dir, s)
        const vine = figure(m, [[10, 18], [68, 91, 144, 3, 230, 9], [127, 5, 85, 110, 10, 18], []])
        const scroll = figure(m, [
          [15, 25],
          [52, 6, 115, 13, 91, 39],
          [73, 56, 52, 29, 76, 27],
        ])
        const leaf = figure(m, [
          [26, 33],
          [85, 65, 112, 21, 153, 29],
          [112, 33, 99, 81, 26, 33],
          [],
        ])
        const petal = figure(m, [[19, 34], [26, 68, 48, 57, 58, 77], [41, 70, 21, 80, 19, 34], []])
        for (const p of [vine, leaf, petal]) {
          stroke(p, low, 4 * s, 0.8)
          fill(p, metalwork)
          stroke(p, tint, 1.8 * s)
        }
        stroke(scroll, low, 7 * s, 0.77)
        stroke(scroll, tint, 4.8 * s)
        stroke(scroll, pearl, 1.45 * s)
        point(mid + (dir * 76 * s) / perimeter, base + 27 * s, 5 * s, pearl)
        point(mid + (dir * 167 * s) / perimeter, base + 23 * s, 4 * s, tint)
        jewel(mid + (dir * 233 * s) / perimeter, base + 9 * s, 13 * s, 9 * s, ruby, pearl)
      }
      const h = base + 30 * s
      jewel(mid, h, 37 * s, 44 * s, metal, pearl)
      jewel(mid, h, 28 * s, 36 * s, ruby, tint)
      flare(mid - 0.003, h - 14 * s, 11 * s)
      point(mid, base + 85 * s, 5 * s, tint)
    }
    for (const t of [0.25, 0.75]) {
      jewel(t, Math.max(width, 24 * scale), 22 * scale, 23 * scale, ruby, pearl)
      for (const side of [-0.012, 0.012]) point(t + side, width * 0.66, 4 * scale, pearl)
    }
    return
  }

  if (style === 'Crystal') {
    const w = rim * 1.29
    const colors = [pearl, tint, mix(tint, '#6f83e0', 0.38), white, mix(tint, night, 0.36), tint]
    ring(w * 0.5, w + 5, metal, 0.47)
    ring(w * 0.5, w, linear([silver, metal, white, tint, metal]), 0.55)
    const count = shape === 'circle' ? 32 : 40
    for (let i = 0; i < count; i++) {
      const t = i / count,
        end = (i + 1) / count
      const cut = t + (i % 2 ? 0.28 : 0.65) / count
      const a = at(t, 0),
        b = at(end, 0),
        e = at(end, w),
        f = at(t, w),
        m = at(cut, w * (i % 2 ? 0.68 : 0.38))
      polygon([a, b, m], colors[(i + 2) % 6], 0.55)
      polygon([b, e, m], colors[(i + 3) % 6], 0.78)
      polygon([e, f, m], colors[i % 6], 0.67)
      polygon([f, a, m], colors[(i + 1) % 6], 0.53)
      const edge = new Path2D()
      edge.moveTo(...a)
      edge.lineTo(...m)
      edge.lineTo(...e)
      stroke(edge, white, 1.6 * scale, 0.69)
    }
    ring(3, 3 * scale, pearl)
    ring(w, 3.4 * scale, pearl, 0.94)
    for (const t of [0.125, 0.375, 0.625, 0.875]) {
      const d = w * 0.9
      halo(t, d, 78 * scale, pearl, glow * 0.91)
      if (r) jewel(t, d, w * 0.69, w * 0.88, tint, white)
      else {
        const m = motif(t, d, scale, scale)
        polygon([m(-44, -8), m(0, -25), m(44, -8), m(0, 22)], tint, 0.86)
        polygon([m(-44, -8), m(0, -25), m(0, 22)], white, 0.66)
      }
      flare(t, d, 29 * scale, white, 0.28)
    }
    return
  }
  if (style === 'Gothic') {
    const w = rim * 0.91
    const onyx = '#130e1a'
    const edge = linear([pearl, tint, low, tint, pearl, tint, low, tint, pearl])
    const stone = color || '#9f3f6b'
    ring(w * 0.52, w + 4, onyx)
    ring(w * 0.54, w * 0.47, edge, 0.91)
    ring(w * 0.54, w * 0.34, onyx)
    ring(w * 0.5, 1.8 * scale, tint, 0.93)
    ring(w, 2.2 * scale, edge)
    for (const t of [0, 0.25, 0.5, 0.75]) {
      const s = scale * (t === 0 ? 0.85 : 1)
      for (const dir of [-1, 1]) {
        const m = motif(t, w - 6 * s, dir * s, s)
        const arch = figure(m, [
          [0, -5],
          [88, 15, 175, -14, 226, 11],
          [161, 13, 93, 15, 88, 52],
          [85, 17, 20, 20, 0, 85],
          [],
        ])
        fill(arch, onyx)
        stroke(arch, onyx, 8 * s)
        stroke(arch, edge, 2.6 * s)
        const lace = figure(m, [[36, 58], [67, 15, 102, 90, 120, 28], [97, 61, 75, 11, 36, 58], []])
        fill(lace, onyx)
        stroke(lace, tint, 2 * s)
        point(t + (dir * 88 * s) / perimeter, w + 68 * s, 4 * s, tint)
        const spear = figure(m, [[9, 22], [22, 76, 7, 67, 0, 104], [0, 104, 0, 45, 9, 22], []])
        fill(spear, onyx)
        stroke(spear, edge, 2 * s)
      }
      jewel(t, w + 17 * s, 22 * s, Math.min(w + 13 * s, 38 * s), stone, tint)
      flare(t, w + 8 * s, 10 * s, pearl, 0.48)
    }
    return
  }

  if (style === 'Laurel') {
    const w = rim * 0.56
    ring(w * 0.5, w + 5, low, 0.75)
    ring(w * 0.5, w, metalwork)
    ring(w * 0.62, 2.8 * scale, pearl, 0.82)
    for (const dir of [-1, 1]) {
      const start = 0.5 + dir * 0.009
      const length = r ? 0.221 : 0.107
      const offset = 33 * scale
      sweep(start, start + dir * length, w, offset, 6 * scale, low, 0.65)
      sweep(start, start + dir * length, w, offset, 3.4 * scale, tint)
      const count = r ? 10 : 5
      for (let i = 0; i < count; i++) {
        const u = (i + 0.3) / count
        const t = start + length * u * dir
        const d = w + Math.sin(Math.PI * u) * offset
        const s = Math.min(scale, 1.11) * (1 - u * 0.43)
        for (const side of [1, -1]) {
          if (side === -1 && (i === 0 || i === count - 1)) continue
          const m = motif(t, d, s * dir, s * (side === 1 ? 1 : -0.59))
          const leaf = figure(m, [[0, 0], [36, 5, 51, 43, 76, 50], [40, 58, 15, 36, 0, 0], []])
          stroke(leaf, low, 4 * s, 0.74)
          fill(leaf, metalwork)
          const face = figure(m, [[0, 0], [36, 5, 51, 43, 76, 50], [40, 33, 26, 18, 0, 0], []])
          fill(face, pearl, 0.77)
          stroke(leaf, tint, 1.6 * s)
        }
      }
      for (const j of r ? [0.255, 0.271, 0.287] : [0.129, 0.141, 0.153])
        point(0.5 + dir * j, w + 5 * scale, (1 - (j - (r ? 0.255 : 0.129)) * 23) * 7 * scale, pearl)
    }
    jewel(0.5, w + 20 * scale, 30 * scale, 35 * scale, mix(ink, light, 0.59), tint)
    flare(0.5, w + 12 * scale, 12 * scale, pearl, 0.6)
  }
}
