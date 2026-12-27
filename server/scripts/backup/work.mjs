import { randomUUID } from 'node:crypto'
import { join, basename } from 'node:path'
import { readFile, rename, rm, unlink } from 'node:fs/promises'
import { exists, write, requireSafe, regular, idPattern } from './vault.mjs'

// Only the current vault lock holder may claim or discard private staging.
// Never scan by prefix for deletion. Only the exact directory allocated by
// this operation is disposable, and only before its final rename.
function journal(root, kind) {
  requireSafe(kind === 'capture' || kind === 'delivery', 'scratch')
  return join(root, '.' + kind + '-work')
}
export async function claim(root, kind, dir) {
  const path = journal(root, kind)
  const { dev, ino } = await exists(dir)
  const tmp = path + '-' + randomUUID()
  await write(tmp, JSON.stringify({ name: basename(dir), dev, ino }))
  await rename(tmp, path)
}
export async function reclaim(root, kind) {
  const path = journal(root, kind)
  if (!(await exists(path))) return
  requireSafe((await regular(path)) <= 1024, 'scratch')
  const { name, dev, ino } = JSON.parse(await readFile(path, 'utf8'))
  requireSafe(
    typeof name === 'string' &&
      (kind === 'delivery'
        ? /^\.transfer-[A-Za-z0-9]{6}$/.test(name)
        : name.startsWith('.partial-v2-') && idPattern.test(name.slice(9))),
    'scratch',
  )
  const dir = join(root, name)
  const info = await exists(dir)
  if (info) {
    requireSafe(info.isDirectory() && dev === info.dev && ino === info.ino, 'scratch')
    await rm(dir, { recursive: true, maxRetries: 3 })
  }
  await unlink(path)
}
