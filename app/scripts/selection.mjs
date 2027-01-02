import { paletteTint } from '../src/atmosphere.ts'
import { buffer } from 'node:stream/consumers'
import { crc32 } from 'node:zlib'
import { openPromise } from 'yauzl'
import { prepare } from './prepare.mjs'

import { validateThemes } from '../src/content/schema.ts'
import { fields, safeText } from '../src/content/editorial.ts'
function check(ok, reason) {
  if (!ok) throw Error(reason)
}
export function validateSelection(plan) {
  fields(
    plan,
    'slug number title description theme publishedAt swatches cover works' +
      (plan?.themes === undefined ? '' : ' themes'),
  )
  validateThemes(plan)
  check(/^[a-z][a-z0-9-]{0,59}$/.test(plan.slug), 'Invalid release slug')
  for (const value of [plan.slug, plan.title, plan.description]) safeText(value)
  check(Array.isArray(plan.works) && plan.works.length > 0, 'Choose at least one scene')
  const seen = new Set()
  for (const work of plan.works) {
    fields(
      work,
      'scene id slug title alt portrait landscape tags palette ' +
        (work?.content === 'scenery' ? 'content' : 'hair') +
        ' light',
    )
    check(
      Number.isSafeInteger(work.scene) && work.scene > 0 && !seen.has(work.scene),
      'Invalid or duplicate selection',
    )
    seen.add(work.scene)
    check(Array.isArray(work.tags), 'Expected tags')
    for (const value of [work.slug, work.title, work.alt, ...work.tags]) safeText(value)
    check(/^[a-z][a-z0-9-]{0,59}$/.test(work.slug), 'Invalid work slug')
  }
}

export function project(plan, assets) {
  const { works, ...info } = plan
  return {
    release: { ...info, id: plan.slug, members: works.map((w) => w.id) },
    works: works.map((w) => ({
      id: w.id,
      slug: w.slug,
      title: w.title,
      alt: w.alt,
      theme: plan.theme,
      publishedAt: plan.publishedAt,
      portrait: w.portrait,
      landscape: w.landscape,
      tags: w.tags,
      palette: w.palette,
      ...(w.content === 'scenery' ? { content: w.content } : { hair: w.hair }),
      light: w.light,
      tint: paletteTint(w.palette),
      variants: assets.get(w.scene),
    })),
  }
}

// Never extract source files or use ZIP entry names as paths.
export async function readScenes(path, plan, put) {
  const zip = await openPromise(path, { strictFileNames: true, autoClose: false })
  const seen = new Set()
  try {
    for await (const entry of zip.eachEntry()) {
      const match = /^scene-(\d{2,})\.png$/.exec(entry.fileName)
      check(
        match && !entry.isEncrypted(),
        'Expected a Download Selected ZIP with scene-NN.png entries only',
      )
      const scene = Number(match[1])
      check(!seen.has(scene), 'Duplicate scene')
      seen.add(scene)
      const work = plan.works.find((w) => w.scene === scene)
      if (!work) continue
      check(entry.uncompressedSize <= 96 * 1024 * 1024, 'Scene exceeds 96 MiB')
      const bytes = await buffer(await zip.openReadStreamPromise(entry))
      check(
        bytes.length === entry.uncompressedSize &&
          crc32(bytes) === entry.crc32 &&
          bytes.toString('hex', 0, 8) === '89504e470d0a1a0a',
        'Invalid scene PNG',
      )
      const generated = await prepare(bytes, work.slug, 1)
      await put(work, generated)
    }
    check(
      plan.works.every((w) => seen.has(w.scene)),
      'Selected scene missing from ZIP',
    )
  } finally {
    zip.close()
  }
}
