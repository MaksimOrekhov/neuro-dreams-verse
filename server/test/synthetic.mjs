import { live } from '../../app/src/content/live.ts'
import { publicRoot } from '../scripts/catalog/source.mts'
import { copyFile, link, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
export async function synthetic(n, root, template = live, generated) {
  const data = structuredClone(template)
  const sample = data.works.at(-1).variants.thumb
  if (generated) sample.bytes = generated.length
  const first = data.works[0]
  data.works = []
  data.releases = []
  for (let i = 0; i < n; i++) {
    const path = 'synthetic-' + i + '.webp'
    // Hard links only within this fixture. Stay below the Windows per-file limit.
    if (i % 500 === 0) {
      if (generated) await writeFile(join(root, path), generated)
      else await copyFile(join(publicRoot, sample.url), join(root, path))
    } else await link(join(root, 'synthetic-' + (i - (i % 500)) + '.webp'), join(root, path))
    const file = { ...sample, url: './' + path }
    data.works.push({
      ...first,
      id: i,
      slug: 'test-' + i,
      title: 'Test ' + i,
      variants: { thumb: file, preview: file, download: file },
    })
    if (i % 25 === 0)
      data.releases.push({
        ...template.releases.find((r) => r.theme === first.theme),
        id: 'R' + i,
        slug: 'r-' + i,
        number: i + 1,
        cover: i,
        members: [],
      })
    data.releases.at(-1).members.push(i)
  }
  data.home = { latestCount: 4, collections: ['R0'], featured: [{ work: 0, release: 'R0' }] }
  return data
}
