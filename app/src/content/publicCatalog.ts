import type { Edition } from './live.ts'
import type { Manifest } from './schema.ts'

// Published editions are append-only. The sample manifest stays available to
// regression tests and the importer, without occupying slots on the public home page.
export function publicEditions(history: Edition[]) {
  for (const entry of history) {
    if (
      'orientation' in entry ||
      'orientation' in entry.release ||
      'version' in entry ||
      entry.works.some((work) => 'orientation' in work)
    )
      throw new Error('Expected legacy Mobile edition')
  }
  // Retire the pilot without freeing its ID or changing historical receipts.
  return history.filter(({ release }) => release.id !== 'winter-watch')
}

export function publicCatalog(history: Edition[]): Manifest {
  const entries = publicEditions(history)
  const releases = entries.map(({ release }) => release)
  const newest = [...releases].reverse()
  const featured = new Set<number>()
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
        .filter(({ work }) => !featured.has(work) && featured.add(work))
        .slice(0, 8),
      collections: newest.slice(0, 2).map((r) => r.id),
      latestCount: 4,
    },
  }
}
