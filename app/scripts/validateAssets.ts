import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { roles, validateManifest, type Manifest } from '../src/content/schema.ts'

export function validateAssets(data: Manifest, root: string) {
  validateManifest(data)
  const seen = new Set<string>()
  for (const work of data.works) {
    for (const role of roles) {
      const file = work.variants[role]
      if (seen.has(file.url)) continue
      seen.add(file.url)
      const bytes = readFileSync(join(root, file.url))
      // V1 accepts lossy, single-image VP8 WebP files.
      if (
        bytes.length !== file.bytes ||
        bytes.length < 30 ||
        bytes.toString('latin1', 0, 4) !== 'RIFF' ||
        bytes.readUInt32LE(4) + 8 !== file.bytes ||
        (file.url.startsWith('./releases/') &&
          bytes.readUInt32LE(16) + 20 + (bytes.readUInt32LE(16) % 2) !== file.bytes) ||
        bytes.toString('latin1', 8, 16) !== 'WEBPVP8 ' ||
        bytes.readUIntLE(23, 3) !== 0x2a019d ||
        (bytes.readUInt16LE(26) & 16383) !== file.width ||
        (bytes.readUInt16LE(28) & 16383) !== file.height
      )
        throw new Error(
          'Invalid WebP metadata: ' +
            work.slug +
            ' ' +
            role +
            ' ' +
            file.width +
            ' × ' +
            file.height +
            ' ' +
            file.url +
            '. Regenerate assets and update the manifest.',
        )
    }
  }

  // Vite copies the entire public tree. Never ship leftovers from an interrupted import.
  const checkDirectory = (url: string) => {
    const path = join(root, url)
    const stat = lstatSync(path)
    if (stat.isDirectory()) {
      for (const name of readdirSync(path)) checkDirectory(url + '/' + name)
    } else if (!stat.isFile() || !seen.has(url)) throw Error('Unlisted release file: ' + url)
  }
  if (existsSync(join(root, 'releases'))) checkDirectory('./releases')
}
