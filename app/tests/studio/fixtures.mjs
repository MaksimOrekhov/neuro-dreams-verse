import sharp from 'sharp'
import { crc32 } from 'node:zlib'
import { writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import fixtures from './cases.json' with { type: 'json' }
export const cases = fixtures.cases
export function request(c) {
  const template = fixtures.draft.works[0]
  return {
    version: c.version ?? 1,
    operation: 'prepare',
    draft: {
      ...fixtures.draft,
      ...c.draftPatch,
      works: c.scenes.map((n) => ({
        ...template,
        key: 's' + n,
        scene: n,
        title: n === 1 ? template.title : 'Bird ' + n,
      })),
    },
  }
}
// Small, deterministic, stored NS-007 archives. No source artwork in Git.
export async function zip(count = 10, file, large = false, hue = 0) {
  const records = [],
    directory = []
  let offset = 0
  for (let n = 1; n <= count; n++) {
    const name = Buffer.from(file ?? 'scene-' + String(n).padStart(2, '0') + '.png')
    const bytes = await sharp({
      create: {
        width: large ? 1440 : 24 + n,
        height: large ? 2560 : n === 2 ? 16 : 56,
        channels: 3,
        background: { r: 22 * n, g: 100 + hue, b: 32 },
      },
    })
      .png()
      .toBuffer()
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50)
    header.writeUInt16LE(20, 4)
    header.writeUInt32LE(crc32(bytes), 14)
    header.writeUInt32LE(bytes.length, 18)
    header.writeUInt32LE(bytes.length, 22)
    header.writeUInt16LE(name.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50)
    header.copy(central, 6, 4)
    central.writeUInt32LE(offset, 42)
    records.push(header, name, bytes)
    directory.push(central, name)
    offset += 30 + name.length + bytes.length
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(count, 8)
  end.writeUInt16LE(count, 10)
  end.writeUInt32LE(Buffer.concat(directory).length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...records, ...directory, end])
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const c of cases) {
    const dir = join(process.argv[2], c.reuse ?? c.name)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, c.name + '.json'), JSON.stringify(request(c)))
    await writeFile(join(dir, 'selected.zip'), await zip(c.file ? 1 : 10, c.file))
  }
}
