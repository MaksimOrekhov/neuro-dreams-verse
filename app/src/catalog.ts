export const themes = ['Celestial', 'Gothic', 'Nature', 'Myth'] as const
export type Theme = typeof themes[number]
export type Wallpaper = {
  id: number
  theme: Theme
  name: string
  src: string
  tint: string
}

function wallpaper(id: number, name: string, theme: Theme, tint: string): Wallpaper {
  return { id, name, theme, tint, src: './art' + id + '.webp' }
}

export const artworks = [
  wallpaper(0, 'Moonveil', 'Celestial', '#342052'),
  wallpaper(1, 'Crimson Rose', 'Gothic', '#59172d'),
  wallpaper(2, 'Verdant Crown', 'Nature', '#214438'),
  wallpaper(3, 'Foxfire', 'Myth', '#702138'),
  wallpaper(4, 'Solar Bloom', 'Celestial', '#6a3c20'),
  wallpaper(5, 'Frostfall', 'Nature', '#213962'),
  wallpaper(6, 'Red Eclipse', 'Gothic', '#5a1527'),
  wallpaper(7, 'Astral Veil', 'Myth', '#462260')
]
