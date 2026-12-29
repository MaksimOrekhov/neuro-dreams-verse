import type { Wallpaper } from '../../catalog'
import { frame, move, type Frame, type Point } from '../../fit.ts'
import type { Style } from './frames'

export type Draft = { crop: Frame; style: Style; size: number; social: boolean }
export const sizes = [256, 512, 1024] as const
const center = { x: 0.5, y: 0.5 }
const focus = (point: string) => point.split(' ').map((value) => parseFloat(value) / 100)

// A very tight crop or a small original can rule out every PNG size.
function available(crop: Frame, requested: number) {
  const max = Math.min(requested || 512, crop.width, crop.height)
  return sizes.reduce<number>((best, n) => (n <= max ? n : best), 0)
}

export function initial(work: Wallpaper): Draft {
  const [x, y] = focus(work.portrait)
  const [u, v] = focus(work.landscape)
  // Creative Atelier uses the wider shot's vertical focus to allow for headroom.
  const percent = Math.max(125, Math.min(176, Math.round(188 - 160 * v)))
  const crop = frame(work.size, 1, percent / 100, { x: (x + u) / 2, y: 0.44 * y + 0.56 * v })
  return {
    crop: { ...crop, zoom: percent },
    style: {
      shape: 'circle',
      frame: 'Original',
      color: null,
      opacity: 100,
      glow: 40,
      thickness: 48,
    },
    size: available(crop, 512),
    social: false,
  }
}

// Match Moonlight's integer zoom percentages at the editor boundary.
export function zoom(
  work: Wallpaper,
  crop: Frame,
  percent: number,
  from: Point = center,
  to = from,
) {
  const z = Math.max(100, Math.min(300, Math.round(percent)))
  return { ...move(work.size, 1, crop, z / 100, from, to), zoom: z }
}

export function pan(work: Wallpaper, crop: Frame, dx: number, dy: number) {
  return zoom(work, crop, crop.zoom, { x: 0, y: 0 }, { x: dx / crop.width, y: dy / crop.height })
}

export function fitSize(work: Wallpaper, crop: Frame, size: number) {
  const side = Math.min(work.size.width, work.size.height)
  if (crop.width >= size || side < size) return crop
  return zoom(work, crop, Math.floor((side * 100) / size))
}

function sameDraft(a: Draft, b: Draft) {
  return (
    a.size === b.size &&
    a.social === b.social &&
    a.crop.x === b.crop.x &&
    a.crop.y === b.crop.y &&
    a.crop.zoom === b.crop.zoom &&
    a.crop.width === b.crop.width &&
    a.crop.height === b.crop.height &&
    a.style.shape === b.style.shape &&
    a.style.frame === b.style.frame &&
    a.style.color === b.style.color &&
    a.style.opacity === b.style.opacity &&
    a.style.glow === b.style.glow &&
    a.style.thickness === b.style.thickness
  )
}

// Updates replace drafts. Keep only scalar settings and rectangles in memory.
class Timeline {
  current: Draft
  private start?: Draft
  private past: Draft[] = []
  private future: Draft[] = []

  constructor(draft: Draft) {
    this.current = draft
  }

  get canUndo() {
    return this.past.length > 0 || (!!this.start && !sameDraft(this.start, this.current))
  }

  get canRedo() {
    return this.future.length > 0 && (!this.start || sameDraft(this.start, this.current))
  }

  get gestureCrop() {
    return this.start?.crop ?? this.current.crop
  }

  begin() {
    this.start ??= this.current
  }

  update(next: Draft) {
    const discrete = !this.start
    this.begin()
    // Pinching beyond a threshold and back must not change the output size.
    const requested = this.start && this.current.size === next.size ? this.start.size : next.size
    this.current = { ...next, size: available(next.crop, requested) }
    if (discrete) this.end()
  }

  end() {
    if (this.start && !sameDraft(this.start, this.current)) {
      this.past.push(this.start)
      if (this.past.length > 70) this.past.shift()
      this.future = []
    }
    this.start = undefined
  }

  undo() {
    this.end()
    const previous = this.past.pop()
    if (previous) {
      this.future.push(this.current)
      this.current = previous
    }
  }

  redo() {
    this.end()
    const next = this.future.pop()
    if (next) {
      this.past.push(this.current)
      this.current = next
    }
  }
}

// Expose the public surface so raw and Vue-reactive histories are interchangeable.
export type History = Pick<Timeline, keyof Timeline>
export const History = Timeline

// A catalogue refresh replaces JS objects, including unchanged originals.
// Retain settings only for the same published file, never decoded pixels.
const drafts = new Map<string, History>()
function identity(work: Wallpaper) {
  const { url, version, width, height } = work.variants.download
  return JSON.stringify([work.id, work.slug, url, version, width, height])
}
export function sessionHistory(work: Wallpaper, published: readonly Wallpaper[]) {
  const available = new Set(published.map(identity))
  for (const key of drafts.keys()) if (!available.has(key)) drafts.delete(key)
  const key = identity(work)
  let history = drafts.get(key)
  if (!history) {
    history = new History(initial(work))
    drafts.set(key, history)
  }
  return history
}
