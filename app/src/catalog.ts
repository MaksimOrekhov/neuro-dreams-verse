import type { Traits } from './filters'
export const slug = (name: string) => name.toLowerCase().replaceAll(' ', '-')
export const themes = ['Celestial', 'Gothic', 'Nature', 'Myth'] as const
export type Theme = (typeof themes)[number]
export type Wallpaper = Traits & {
  id: number
  theme: Theme
  name: string
  src: string
  size: { width: number; height: number }
  tint: string
  portrait: string
  landscape: string
}

function wallpaper(
  id: number,
  name: string,
  theme: Theme,
  tint: string,
  portrait: string,
  landscape: string,
  traits: Traits,
  size = { width: 617, height: 617 },
): Wallpaper {
  return {
    ...traits,
    size,
    id,
    portrait,
    landscape,
    name,
    theme,
    tint,
    src: './art' + id + '.webp',
  }
}

export const artworks = [
  wallpaper(0, 'Moonveil', 'Celestial', '#342052', '49% 24%', '50% 18%', {
    palette: ['Violet', 'Silver'],
    light: 'Soft',
    hair: 'Silver',
  }),
  wallpaper(1, 'Crimson Rose', 'Gothic', '#59172d', '67% 24%', '50% 9%', {
    palette: ['Red', 'Gold'],
    light: 'Dark',
    hair: 'Black',
  }),
  wallpaper(2, 'Verdant Crown', 'Nature', '#214438', '51% 24%', '50% 12%', {
    palette: ['Green', 'Gold'],
    light: 'Soft',
    hair: 'Black',
  }),
  wallpaper(3, 'Foxfire', 'Myth', '#702138', '48% 24%', '50% 10%', {
    palette: ['Rose', 'Red'],
    light: 'Bright',
    hair: 'Auburn',
  }),
  wallpaper(4, 'Solar Bloom', 'Celestial', '#6a3c20', '50% 24%', '50% 11%', {
    palette: ['Gold'],
    light: 'Bright',
    hair: 'Blonde',
  }),
  wallpaper(5, 'Frostfall', 'Nature', '#213962', '51% 24%', '50% 7%', {
    palette: ['Blue', 'Silver'],
    light: 'Bright',
    hair: 'Silver',
  }),
  wallpaper(6, 'Red Eclipse', 'Gothic', '#5a1527', '51% 24%', '50% 14%', {
    palette: ['Red', 'Silver'],
    light: 'Dark',
    hair: 'Black',
  }),
  wallpaper(7, 'Astral Veil', 'Myth', '#462260', '59% 24%', '50% 9%', {
    palette: ['Violet', 'Rose'],
    light: 'Soft',
    hair: 'Violet',
  }),
]
