import type { Work } from './catalog'
import { initialFrame as fit, move as pan, type Frame, type Point, type Size } from '../fit.ts'
import { limits, ratios } from '../mediaLimits.ts'

export type { Frame, Point, Size as Dimensions } from '../fit.ts'
export type Picture = { crop: Frame; output: Size }
export type Screen = 'Clean' | 'Lock' | 'Home'
export const screens: Screen[] = ['Clean', 'Lock', 'Home']
export const formats = ratios
export const lowerClock = 0.69
export const bottomLimit = 0.755

// Both editorial focal points inform the amount of headroom. The clock stays
// at the top even when the publication needs the compact date treatment.
export function topClock(work: Work) {
  const high =
    parseFloat(work.portrait.split(' ')[1]) < 20 || parseFloat(work.landscape.split(' ')[1]) < 5
  return high ? 0.082 : 0.111
}

// Only downsample when the requested size fits the selected source pixels.
// Original-ratio and custom screens may exceed the production encoder budget.
export function picture(frame: Frame, target?: Size): Picture {
  const chosen =
    target && target.width <= frame.width && target.height <= frame.height ? target : frame
  const factor = Math.min(
    1,
    limits.edge / Math.max(chosen.width, chosen.height),
    Math.sqrt(limits.output / (chosen.width * chosen.height)),
  )
  const output = {
    width: Math.max(1, Math.floor(chosen.width * factor)),
    height: Math.max(1, Math.floor(chosen.height * factor)),
  }
  if (output.width === frame.width && output.height === frame.height) return { crop: frame, output }

  // Trim fractional margins symmetrically. Preview and export share the
  // same source rectangle, even for foldable screens with rounded dimensions.
  const scale = Math.min(frame.width / output.width, frame.height / output.height)
  const width = Math.min(frame.width, output.width * scale)
  const height = Math.min(frame.height, output.height * scale)
  return {
    crop: {
      ...frame,
      x: frame.x + (frame.width - width) / 2,
      y: frame.y + (frame.height - height) / 2,
      width,
      height,
    },
    output,
  }
}

// Public and private previews both use the same production fitter and
// publication focus. The editor expresses zoom in whole percentage points.
export function initialFrame(work: Work, ratio: number) {
  const frame = fit(work, ratio, work.portrait)
  if (frame.height < work.height) {
    // Inner foldable screens crop vertically. Respect the upper focus supplied
    // for wide formats, leaving headroom for the top clock.
    const focus = parseFloat(work.landscape.split(' ')[1]) / 100
    frame.y = Math.min(frame.y, Math.max(0, Math.round(work.height * focus - frame.height * 0.32)))
  }
  return { ...frame, zoom: 100 }
}

export function face(work: Work, frame: Frame) {
  const [x, y] = work.portrait.split(' ').map((v) => parseFloat(v) / 100)
  return {
    x: (work.width * x - frame.x) / frame.width,
    y: (work.height * y - frame.y) / frame.height,
  }
}

export function move(
  work: Work,
  ratio: number,
  start: Frame,
  percent: number,
  from: Point,
  to: Point,
) {
  const zoom = Math.min(300, Math.max(100, Math.round(percent)))
  return { ...pan(work, ratio, start, zoom / 100, from, to), zoom }
}

export function adjust(work: Work, ratio: number, frame: Frame, zoom: number) {
  const { x, y } = face(work, frame)
  const at = x > 0 && x < 1 && y > 0 && y < 1 ? { x, y } : { x: 0.5, y: 0.5 }
  return move(work, ratio, frame, zoom, at, at)
}

export function nudge(work: Work, frame: Frame, x: number, y: number) {
  return {
    ...frame,
    x: Math.max(0, Math.min(Math.round(frame.x - x * frame.width), work.width - frame.width)),
    y: Math.max(0, Math.min(Math.round(frame.y - y * frame.height), work.height - frame.height)),
  }
}

export function cropStyle(work: Work, frame: Frame) {
  return {
    width: (work.width / frame.width) * 100 + '%',
    height: (work.height / frame.height) * 100 + '%',
    left: (-frame.x / frame.width) * 100 + '%',
    top: (-frame.y / frame.height) * 100 + '%',
  }
}
