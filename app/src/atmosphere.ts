import type { Color } from './filters.ts'

// Dark surface tones, separate from the bright filter and release swatches.
const tones: Record<Color, string> = {
  Blue: '#193955',
  Violet: '#382058',
  Rose: '#531c3b',
  Red: '#571c24',
  Gold: '#523718',
  Green: '#133f36',
  Silver: '#323c50',
}
export function paletteTint(palette: Color[]) {
  const [first, second] = palette
  const a = tones[first] ?? '#292038'
  const b = tones[second] ?? a
  const channel = (hex: string, i: number) => parseInt(hex.slice(i, i + 2), 16)
  return (
    '#' +
    [1, 3, 5]
      .map((i) =>
        Math.round((channel(a, i) * 3 + channel(b, i)) / 4)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  )
}

// Legacy Studio exports used a collection swatch for every wallpaper.
// Preserve authored dark tints and bound the brightness of old swatches.
export function atmosphere({ tint, palette }: { tint: string; palette: Color[] }) {
  return [1, 3, 5].some((i) => parseInt(tint.slice(i, i + 2), 16) > 112)
    ? paletteTint(palette)
    : tint
}
