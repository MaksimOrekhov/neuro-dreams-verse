import { validateEditorial } from './editorial.ts'
import { manifest } from './manifest.ts'
import type { Manifest, Release, Work } from './schema.ts'
import editions from './published.json' with { type: 'json' }

export type Edition = { release: Release; works: Work[] }
export function combine(base: Manifest, entries: Edition[]): Manifest {
  validateEditorial(entries)
  return {
    ...base,
    works: [...base.works, ...entries.flatMap((entry) => entry.works)],
    releases: [...base.releases, ...entries.map((entry) => entry.release)],
  }
}
export const live = combine(manifest, editions as Edition[])
