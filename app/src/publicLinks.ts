export const site =
  import.meta.env?.VITE_PUBLIC_SITE || 'https://maksimorekhov.github.io/neuro-dreams-verse/'
// The static VPS has an explicit route allowlist. Pages still runs under a subdirectory.
export const cleanUrls =
  site === 'https://ndverse.net/' && import.meta.env?.VITE_CATALOG_MODE === 'static'
export const homePath = cleanUrls ? '/' : '/home'
export const wallpaperPath = (slug: string) => 'wallpapers/' + slug + '/'
export const collectionPath = (slug: string) => 'collections/' + slug + '/'
export const canonical = (path: string) => new URL(path, site).href
