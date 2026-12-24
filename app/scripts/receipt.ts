import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Edition } from '../src/content/live.ts'
import { roles } from '../src/content/schema.ts'

export function receipt(entry: Edition, dir: string) {
  const release = entry.release.id
  return {
    release,
    links: ['#/collections/' + release, ...entry.works.map((w) => '#/wallpapers?art=' + w.slug)],
    assets: entry.works.flatMap((w) =>
      roles.map((role) => {
        const { url, bytes } = w.variants[role]
        const data = readFileSync(join(dir, url))
        if (data.length !== bytes) throw Error('Asset size mismatch')
        return { url, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') }
      }),
    ),
  }
}
