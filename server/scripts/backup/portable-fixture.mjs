import { createRequire } from 'node:module'
import { mkdtemp, rm, writeFile, unlink } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import template from '../../test/manifest-v1.json' with { type: 'json' }
import { synthetic } from '../../test/synthetic.mjs'
import { fixture } from '../../test/media-fixture.mjs'

export const ids = ['R-2', 'r-2', 'R_2', 'r10', 'R2']
const sharp = createRequire(new URL('../../../app/package.json', import.meta.url))('sharp')
const { width, height } = template.works.at(-1).variants.thumb
function image(background) {
  return sharp({ create: { width, height, channels: 3, background } })
    .webp({ quality: 95 })
    .toBuffer()
}

// Fixed workload for fault injection. No reads from the live media tree.
export async function faultFixture(run) {
  const dir = await mkdtemp(resolve('node_modules/synth-'))
  try {
    const data = await synthetic(9, dir, template, await image('#366699'))
    let serial = 0
    for (const w of data.works) {
      // The shared paths are hard links. Remove only our local alias before replacing it.
      await unlink(join(dir, w.variants.thumb.url))
      for (const role of Object.keys(w.variants)) {
        const bytes = await image({ r: ++serial * 8, g: 110, b: 30 })
        const url = './sample-' + w.id + '-' + role + '.webp'
        await writeFile(join(dir, url), bytes)
        w.variants[role] = { ...w.variants[role], url, bytes: bytes.length }
      }
    }
    return await fixture((ctx) => run(ctx, data, dir), data, dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
export async function portableFixture(locale, run) {
  const dir = await mkdtemp(resolve('node_modules/synth-'))
  try {
    const data = await synthetic(ids.length, dir, template, await image('#366699'))
    const sparse = [0, 7, 23, 61, 103]
    for (const w of data.works) {
      w.id = sparse[w.id]
      w.alt = 'Synthetic sample'
    }
    data.releases = ids.map((id, i) => ({
      ...data.releases[0],
      id,
      title: 'Release ' + i,
      description: 'Synthetic fixture',
      slug: 'edition-' + i,
      number: i + 1,
      cover: data.works[i].id,
      members: [data.works[i].id],
    }))
    data.home.collections = [ids[0]]
    data.home.featured[0].release = ids[0]
    return await fixture((ctx) => run(ctx, dir, data), data, dir, locale)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
