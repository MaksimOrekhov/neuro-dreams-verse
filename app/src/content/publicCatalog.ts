import type { Edition } from './live.ts'
import type { Manifest } from './schema.ts'

// Published editions are append-only. The sample manifest stays available to
// regression tests and the importer, without occupying slots on the public home page.
export function publicCatalog(entries: Edition[]): Manifest {
  const releases = entries.map(({ release }) => release)
  const newest = [...releases].reverse()
  return {
    version: 1,
    works: entries.flatMap(({ works }) => works),
    releases,
    home: {
      featured: newest
        .flatMap(({ id, cover, members }) =>
          [cover, ...members.filter((work) => work !== cover)].map((work) => ({
            work,
            release: id,
          })),
        )
        .slice(0, 8),
      collections: newest.slice(0, 2).map((r) => r.id),
      latestCount: 4,
    },
  }
}
