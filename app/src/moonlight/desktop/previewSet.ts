import { illumination, tone, type Artwork } from './collection'
import type manifest from './previews.json'

// The server-rendered mobile pages are built without any preview assets.
const entries =
  import.meta.glob<typeof manifest>('./previews.json', {
    eager: true,
    import: 'default',
  })['./previews.json'] ?? []

const urls = import.meta.glob<string>('./previews/*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
})

// NDV-051B is a set of reduced images, separate from published editions.
export const samples = entries.map(
  ({ slug, title, alt, width, height, theme, x, y, color }, index): Artwork => {
    const image = urls['./previews/ndv-' + slug + '.webp']
    const dimensions = width + ' × ' + height
    const focus = { x: x / 100, y: y / 100 }
    const colors = [tone(color)]
    return {
      id: -(index + 1),
      slug,
      title,
      alt,
      theme,
      focus,
      protectedAreas: [{ x: focus.x - 0.1, y: focus.y - 0.08, width: 0.2, height: 0.2 }],
      palette: [color],
      colors,
      cover: index === 0,
      dimensions,
      ratio: width * 9 === height * 16 ? '16:9' : '7:4',
      resolutions: [dimensions],
      files: [],
      aspect: width / height,
      image,
      thumbnail: image,
      lighting: illumination(color),
      text: [title, alt, theme, ...colors].join(' ').toLowerCase(),
    }
  },
)
