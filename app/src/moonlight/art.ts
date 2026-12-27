import { byId, deck, type Work } from './catalog'
import { grade, type Tone } from './lighting'
export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))
export function tones(id: number): Tone {
  const w = byId(id)
  return w ? grade(w) : ['#090d19', '#45628c', '#9edbff', 0.5, 0.25, 0.5]
}
export function paint(id: number) {
  const [night, light, ink, x] = tones(id)
  return { '--night': night, '--light': light, '--ink': ink, '--pos': x * 100 + '% 24%' }
}
export function interpolate(a: number, b: number, t: number) {
  const from = paint(a),
    to = paint(b)
  if (t < 0.001 || a === b || !CSS.supports('color', 'color-mix(in oklab,white,black)')) return from
  const blend = (key: keyof typeof from) =>
    'color-mix(in oklab, ' + from[key] + ' ' + ((1 - t) * 100).toFixed(2) + '%, ' + to[key] + ')'
  return {
    ...from,
    '--night': blend('--night'),
    '--light': blend('--light'),
    '--ink': blend('--ink'),
  }
}
export const pad = (n: number) => String(n).padStart(2, '0')
export const cycle = (n: number) =>
  deck.length ? ((n % deck.length) + deck.length) % deck.length : 0
export const workLink = (w: Work) => '/work/' + w.slug
export const previewLink = (w: Work) => '/preview/' + w.slug
export const reduce =
  typeof matchMedia === 'function'
    ? matchMedia('(prefers-reduced-motion: reduce)')
    : ({ matches: true } as MediaQueryList)
