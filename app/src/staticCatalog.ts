// Standalone Design System, Audit and frozen test fixtures.
import { staticProvider } from './snapshot.ts'
export { themes, type Wallpaper } from './catalog.ts'
export const { artworks, featuredVolumes } = staticProvider()
