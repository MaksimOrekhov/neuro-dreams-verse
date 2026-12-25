import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { preview } from './review.mjs'
import { describe } from '../../../app/scripts/studio.mjs'
import { live } from '../../../app/src/content/live.ts'
export const long = 'InterdimensionalityDreams'
// Render local copies of existing gallery art only. No database or publication API.
const sample = [10001, 0, 2, 5].map((id) => live.works.find((w) => w.id === id))
const objects = new Map()
for (const w of sample)
  for (const f of Object.values(w.variants))
    objects.set(f.url, await readFile(resolve('../app/public', f.url)))
export async function fixture(count, stress = false, cover = 0, clean = false) {
  const works = Array.from({ length: count }, (_, i) => ({
    ...structuredClone(sample[i % 4]),
    id: i,
  }))
  const release = {
    ...live.releases.find((r) => r.id === 'winter-watch'),
    cover,
    members: works.map((w) => w.id),
  }
  if (stress) {
    release.title = works[0].title = long
    if (count !== 4) {
      release.description = long.repeat(8)
      works[0].alt = long.repeat(6)
      works[0].tags = [long.repeat(3)]
      // A lower focal point on the same file yields size-only and clear frames.
      if (count > 1) works[1] = { ...works[0], id: 1, portrait: '50% 60%' }
    }
  }
  const assets = works.flatMap((w) =>
    Object.values(w.variants).map(({ url, bytes }) => ({
      url,
      bytes,
      sha256: createHash('sha256').update(objects.get(url)).digest('hex'),
    })),
  )
  const report = { entry: { release, works }, assets, frames: works.map(describe) }
  // Exercise the no-warning confirmation branch without changing Studio diagnostics.
  if (clean)
    for (const { crops } of report.frames) for (const c of crops) c.clockRisk = c.undersized = false
  return { report, view: await preview(report, objects) }
}
