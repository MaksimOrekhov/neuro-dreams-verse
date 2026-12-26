export const site =
  import.meta.env?.VITE_PUBLIC_SITE || 'https://maksimorekhov.github.io/neuro-dreams-verse/'
export const wallpaperPath = (slug: string) => 'wallpapers/' + slug + '/'
export const collectionPath = (slug: string) => 'collections/' + slug + '/'
export const canonical = (path: string) => new URL(path, site).href
