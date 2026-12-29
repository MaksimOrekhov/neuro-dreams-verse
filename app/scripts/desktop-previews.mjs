import { createHash } from 'node:crypto'
import manifest from '../src/moonlight/desktop/previews.json' with { type: 'json' }

// The Vite suffix is a cache key. The approved bytes come from NDV-051B.
export function desktopPreviews() {
  const remaining = new Map(manifest.map(({ slug, sha256 }) => [slug, sha256]))
  if (remaining.size !== 13 || remaining.size !== manifest.length)
    throw Error('Unexpected Desktop preview set')
  return {
    file(path) {
      const match = /^assets\/ndv-([a-z0-9-]+)-[\w-]{8}\.webp$/.exec(path)
      const slug = match?.[1]
      const expected = remaining.get(slug)
      if (!expected || !remaining.delete(slug)) throw Error('Unexpected Desktop preview')
      const hash = createHash('sha256')
      return (bytes, final) => {
        hash.update(bytes)
        if (final && hash.digest('hex') !== expected) throw Error('Desktop preview mismatch')
      }
    },
    finish() {
      if (remaining.size) throw Error('Incomplete Desktop preview set')
    },
  }
}
