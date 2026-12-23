export const themes = ['Celestial', 'Gothic', 'Nature', 'Myth'] as const
export type Theme = typeof themes[number]
export type Wallpaper = {
  id: number
  theme: Theme
  name: string
  src: string
  tint: string
  portrait: string
  landscape: string
}

function wallpaper(id: number, name: string, theme: Theme, tint: string, portrait: string, landscape: string): Wallpaper {
  return { id, portrait, landscape, name, theme, tint, src: './art' + id + '.webp' }
}

export const artworks = [
  wallpaper(0, 'Moonveil', 'Celestial', '#342052', '49% 24%', '50% 18%'),
  wallpaper(1, 'Crimson Rose', 'Gothic', '#59172d', '67% 24%', '50% 9%'),
  wallpaper(2, 'Verdant Crown', 'Nature', '#214438', '51% 24%', '50% 12%'),
  wallpaper(3, 'Foxfire', 'Myth', '#702138', '48% 24%', '50% 10%'),
  wallpaper(4, 'Solar Bloom', 'Celestial', '#6a3c20', '50% 24%', '50% 11%'),
  wallpaper(5, 'Frostfall', 'Nature', '#213962', '51% 24%', '50% 7%'),
  wallpaper(6, 'Red Eclipse', 'Gothic', '#5a1527', '51% 24%', '50% 14%'),
  wallpaper(7, 'Astral Veil', 'Myth', '#462260', '59% 24%', '50% 9%')
]
