import { createRequire } from 'node:module'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { synthetic } from '../../test/synthetic.mjs'
import { fixture } from '../../test/media-fixture.mjs'

export const ids = ['R-2', 'r-2', 'R_2', 'r10', 'R2']
export async function portableFixture(locale, run) {
  const dir = await mkdtemp(resolve('node_modules/synth-'))
  try {
    const data = await synthetic(ids.length, dir)
    const { width, height } = data.works[0].variants.thumb
    const sharp = createRequire(new URL('../../../app/package.json', import.meta.url))('sharp')
    const bytes = await sharp({ create: { width, height, channels: 3, background: '#366699' } })
      .webp()
      .toBuffer()
    // All synthetic aliases link only to the fixture's own first copy.
    await writeFile(join(dir, 'synthetic-0.webp'), bytes)
    for (const w of data.works) {
      w.alt = 'Synthetic sample'
      for (const v of Object.values(w.variants)) v.bytes = bytes.length
    }
    data.releases = ids.map((id, i) => ({
      ...data.releases[0],
      id,
      title: 'Release ' + i,
      description: 'Synthetic fixture',
      slug: 'edition-' + i,
      number: i + 1,
      cover: i,
      members: [i],
    }))
    data.home.collections = [ids[0]]
    data.home.featured[0].release = ids[0]
    return await fixture((ctx) => run(ctx, dir, data), data, dir, locale)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
