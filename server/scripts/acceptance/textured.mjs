import { createRequire } from 'node:module'
import { join } from 'node:path'
export async function textured(data, root) {
  const sharp = createRequire(new URL('../../../app/package.json', import.meta.url))('sharp')
  const width = 1440,
    height = 2176
  for (const w of data.works) {
    const raw = Buffer.alloc(width * height * 3)
    let seed = w.id + 1
    for (let i = 0; i < raw.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      raw[i] = ((i % width) / 4 + (seed >>> 26)) % 256
    }
    const file = 'unique-' + w.id + '.webp'
    const { size } = await sharp(raw, { raw: { width, height, channels: 3 } })
      .webp({ quality: 82 })
      .toFile(join(root, file))
    w.variants.download = { ...w.variants.download, width, height, bytes: size, url: './' + file }
  }
}
