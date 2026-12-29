import { createHash } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { live } from '../src/content/live.ts'
import { validateDesktopCatalog } from '../src/desktopContract.ts'

const fixture = fileURLToPath(new URL('../fixtures/desktop/edition.json', import.meta.url))

// This only reads files. It must not import the Studio publisher or issue a review receipt.
export async function checkFile(root, file, inspect) {
  // The contract restricts paths to relative ASCII segments. Reject linked directories too.
  let path = root
  for (const segment of file.path.split('/')) {
    path = join(path, segment)
    const stat = await lstat(path)
    if (stat.isSymbolicLink()) throw Error('Linked asset: ' + file.path)
    if (path === join(root, file.path) && (!stat.isFile() || stat.size !== file.bytes))
      throw Error('Invalid byte count: ' + file.path)
  }
  const bytes = await readFile(path)
  if (createHash('sha256').update(bytes).digest('hex') !== file.sha256)
    throw Error('Invalid SHA-256: ' + file.path)

  inspect?.(bytes, file)
  const image = sharp(bytes, { limitInputPixels: file.width * file.height, failOn: 'warning' })
  const info = await image.metadata()
  if (
    info.format !== file.format ||
    info.width !== file.width ||
    info.height !== file.height ||
    (info.pages ?? 1) !== 1 ||
    (info.orientation ?? 1) !== 1
  )
    throw Error('Invalid image metadata: ' + file.path)
  // Reading only the header would miss corrupt/truncated pixel data.
  await image.raw().toBuffer()
  return bytes
}

export async function checkDesktopEdition(path = fixture) {
  const edition = JSON.parse(await readFile(path, 'utf8'))
  validateDesktopCatalog(live, [edition])
  for (const work of edition.works) {
    for (const file of [work.thumb, work.preview, ...Object.values(work.downloads)])
      await checkFile(dirname(path), file)
  }
  return edition
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length > 3) throw Error('Expected one edition JSON path')
  const edition = await checkDesktopEdition(process.argv[2])
  console.log(
    'Verified Desktop v' +
      edition.version +
      ': ' +
      edition.works.length +
      ' works (local check only)',
  )
}
