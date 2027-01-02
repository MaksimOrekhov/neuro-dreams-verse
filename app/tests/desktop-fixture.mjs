import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import sample from '../fixtures/desktop/edition.json' with { type: 'json' }
import { assets, digest, sizes } from '../scripts/desktop-public.mjs'
import { decision } from '../scripts/premium-qhd.mjs'

export async function makeFixture(folder) {
  const input = structuredClone(sample)
  input.release.cover = input.works.at(-1).id
  for (const [i, w] of input.works.entries()) {
    const source = await readFile(join('fixtures/desktop', w.downloads.qhd.path))
    for (const [role, file] of Object.entries(assets(w))) {
      const width = sizes[role],
        height = (width * 9) / 16
      const bytes = await sharp(source).removeAlpha().resize(width, height).png().toBuffer()
      const chunks = [bytes.subarray(0, 8)]
      for (let j = 8; j < bytes.length; j += 12 + bytes.readUInt32BE(j))
        if (['IHDR', 'IDAT', 'IEND'].includes(bytes.toString('latin1', j + 4, j + 8)))
          chunks.push(bytes.subarray(j, j + 12 + bytes.readUInt32BE(j)))
      const png = Buffer.concat(chunks)
      Object.assign(file, {
        width,
        height,
        format: 'png',
        bytes: png.length,
        sha256: digest(png),
        path: i + '-' + role + '.png',
      })
      await writeFile(join(folder, file.path), png)
    }
    for (const [role, f] of Object.entries(assets(w)))
      if (role !== 'qhd') f.sourceSha256 = w.downloads.qhd.sha256
  }
  return input
}

// Synthetic declarations only. Both works use repository geometric fixtures.
export async function premiumFixture(folder, input) {
  input.version = 2
  const w = input.works[0]
  const qhd = w.downloads.qhd
  qhd.method = 'diffusion-premium'
  const pixels = await sharp(join(folder, qhd.path)).raw().toBuffer()
  w.proof = {
    sourceKind: 'generated',
    sourceWidth: 1280,
    sourceHeight: 720,
    sourceSha256: digest('synthetic source'),
    sourceGraphSha256: digest('synthetic first graph'),
    retryOfSha256: null,
    profile: 'gentle',
    refineGraphSha256: digest('synthetic refine graph'),
    resultSha256: digest('synthetic result'),
    cleanedSha256: qhd.sha256,
    pixelSha256: digest(pixels),
    scale: '2/1',
    pipeline: 'lanczos-vae-diffusion-v1',
    cropped: false,
    expanded: false,
    sourceVerified: true,
    refineVerified: true,
  }
  w.proof.ownerApproval = decision(w.proof)
  return input
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const folder = await mkdtemp(join(tmpdir(), 'ndv-061-'))
  const edition = await premiumFixture(folder, await makeFixture(folder))
  await writeFile(join(folder, 'edition.json'), JSON.stringify(edition))
  console.log(folder)
}
