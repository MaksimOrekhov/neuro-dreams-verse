import { deck } from './catalog'
import { clamp, cycle, tones } from './art'

// Round off the central crossing without moving any resting seat.
// The quadratic joins the adjacent linear paths with matching velocities.
function ramp(value: number) {
  const radius = 0.14
  if (value <= -radius) return 0
  if (value >= radius) return value
  return (value + radius) ** 2 / (4 * radius)
}

// Keep the next card at either edge decoded before it enters the light.
// The signed distance is measured in turns and remains continuous across zero.
export function deckWindow(cursor: number, opening: number) {
  const count = deck.length
  const center = Math.round(cursor)
  const first = center - Math.min(3, Math.floor(count / 2))
  const cards = []
  for (let slot = first; slot < first + Math.min(7, count); slot++) {
    const index = cycle(slot)
    const work = deck[index]
    const delta = index - cursor
    const d = delta - Math.floor(delta / count + 0.5) * count
    const a = Math.abs(d)

    // In a short deck the one returning card passes behind the lead.
    // A pair always travels on opposite sides, even on a reverse turn.
    const behind = count === 3 ? Math.max(0, (a - 1) * 2) : count === 4 ? Math.max(0, a - 1) : 0
    const sign = count === 2 ? (index === 0 ? -1 : 1) : Math.sign(d)
    const x =
      count === 2
        ? 0.79 * Math.sin((a * Math.PI) / 2)
        : behind
          ? 0.79 * Math.cos((behind * Math.PI) / 2)
          : a * 1.12 - 0.66 * ramp(a - 0.5) + 0.2 * Math.max(0, a - 1)
    const tilt = (count === 2 ? x / 0.79 : Math.min(a, 2)) * (1 - behind) * sign
    const depth = Math.min(2.4, a) * opening
    const scale = 1 - depth * 0.12 - 0.13 * behind - (1 - opening) * 0.13
    const y = (1 - opening) * 11 + depth * 4 + behind * 2
    const opacity = clamp((2.5 - a) * 2, 0, 1) * clamp(2 - behind * 2, 0, 1)

    // Move the eye line into the exposed strip on narrow screens. Only the
    // near neighbour uses the correction, otherwise far cards stack on it.
    const face = work.width === work.height ? 0.5 : tones(work.id)[5]
    const mobile = 0.677 * sign + (0.5 - face) * 0.83 - tilt * 0.05
    const adjust =
      clamp(2 * a - 1, 0, 1) * clamp(2 - a, 0, 1) * (1 - behind) * opening * (mobile - x * sign)
    const move = x * sign * opening * 100
    const angle = tilt * opening
    cards.push({
      work,
      index,
      slot: Math.round(cursor + d),
      opacity,
      style: {
        opacity,
        // Seats cross only at whole or half turns. Avoid re-stacking on every frame.
        zIndex: 8 - Math.floor(a * 2),
        transform: `translate3d(calc(${move}% + ${adjust * 100}% * var(--slope, 0)), ${y}%, 0) perspective(1100px) rotateZ(${angle * 10.4}deg) rotateY(${-angle * 11}deg) scale(${scale})`,
      },
      veil: Math.min(0.38, a * 0.16 + 0.06 * Math.min(a, 1)),
    })
  }
  // Distinct records can share the same portrait at a catalogue boundary.
  // Keep the seat closest to the viewer without reordering the DOM.
  const nearest = new Map<string, number>()
  for (const { work, slot } of cards) {
    const previous = nearest.get(work.src)
    if (previous === undefined || Math.abs(slot - cursor) < Math.abs(previous - cursor))
      nearest.set(work.src, slot)
  }
  return nearest.size === cards.length
    ? cards
    : cards.filter(({ work, slot }) => nearest.get(work.src) === slot)
}
