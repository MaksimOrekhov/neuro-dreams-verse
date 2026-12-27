import { atmosphere } from '../atmosphere.ts'
import type { Color } from '../filters.ts'
import type { Wallpaper } from '../catalog.ts'

export type Tone = [string, string, string, number, number, number]
const light: Record<Color, string> = {
  Blue: '#367fe3',
  Violet: '#7145cd',
  Green: '#42a989',
  Rose: '#bc345c',
  Red: '#d3302a',
  Gold: '#cc7b2e',
  Silver: '#7389bc',
}
const highlight: Record<Color, string> = {
  Blue: '#9edbff',
  Violet: '#cebaff',
  Green: '#a4f0dc',
  Rose: '#ffacbd',
  Red: '#ffb18e',
  Gold: '#ffd798',
  Silver: '#c1d9ff',
}
const mix = (a: string, b: string, ratio: number) =>
  '#' +
  [1, 3, 5]
    .map((i) =>
      Math.round(
        parseInt(a.slice(i, i + 2), 16) * (1 - ratio) + parseInt(b.slice(i, i + 2), 16) * ratio,
      )
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')

// Publication records are immutable. Replacing a record never reuses a
// previous palette or waits for a remote image to finish decoding.
const graded = new WeakMap<Pick<Wallpaper, 'portrait' | 'palette' | 'tint'>, Tone>()
export function grade(w: Pick<Wallpaper, 'portrait' | 'palette' | 'tint'>): Tone {
  const cached = graded.get(w)
  if (cached) return cached
  const [x, y] = w.portrait.split(' ').map((value) => parseFloat(value) / 100)
  const [first, second] = w.palette
  const tint = atmosphere(w)
  const accent = light[first] ?? tint
  const glow = mix(accent, second ? light[second] : tint, 0.06)
  const ink = highlight[first] ?? mix(glow, '#ffffff', 0.66)
  const result: Tone = [
    mix('#060812', tint, 0.21),
    mix(glow, tint, 0.04),
    mix(ink, second ? highlight[second] : ink, 0.04),
    x,
    y,
    x,
  ]
  graded.set(w, result)
  return result
}
