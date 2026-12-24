import { createHash, randomUUID } from 'node:crypto'
import { constants, type Stats } from 'node:fs'
import { link, lstat, mkdir, open, readdir, unlink, type FileHandle } from 'node:fs/promises'
import { join, resolve, parse, isAbsolute } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import {
  Missing,
  IntegrityError,
  maxBytes,
  validateKey,
  type ObjectInfo,
  type Candidate,
  type Storage,
} from './storage'

const shard = /^[a-f0-9]{2}$/
const temporary = /^[a-f0-9]{32}\.part$/
const blockSize = 128 * 1024
const stamp = (s: Stats) => [s.dev, s.ino, s.size, s.mtimeMs].join(':')
const code = (error: unknown) => (error as NodeJS.ErrnoException).code

function check(file: ObjectInfo) {
  validateKey(file.sha256)
  if (!Number.isSafeInteger(file.bytes) || file.bytes < 1 || file.bytes > maxBytes)
    throw new IntegrityError()
}

async function block(fd: FileHandle, offset: number, bytes: number) {
  const data = Buffer.allocUnsafe(Math.min(blockSize, bytes - offset))
  let n = 0
  while (n < data.length) {
    const { bytesRead } = await fd.read(data, n, data.length - n, offset + n)
    if (!bytesRead) throw new IntegrityError()
    n += bytesRead
  }
  return data
}

// Bind each block of the second pass to the verified first pass, even on in-place edits.
async function inspect(path: string, file: ObjectInfo, signal?: AbortSignal) {
  const before = await regular(path)
  if (before.size !== file.bytes) throw new IntegrityError()
  const fd = await open(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  )
  try {
    const hash = createHash('sha256')
    const parts: string[] = []
    if (stamp(before) !== stamp(await fd.stat())) throw new IntegrityError()
    for (let pos = 0; pos < file.bytes; pos += blockSize) {
      signal?.throwIfAborted()
      const data = await block(fd, pos, file.bytes)
      hash.update(data)
      parts.push(createHash('sha256').update(data).digest('hex'))
    }
    if (hash.digest('hex') !== file.sha256 || stamp(before) !== stamp(await regular(path)))
      throw new IntegrityError()
    return { fd, parts }
  } catch (error) {
    await fd.close()
    throw error
  }
}

async function regular(path: string) {
  const s = await lstat(path)
  if (!s.isFile() || s.isSymbolicLink()) throw new IntegrityError()
  return s
}

export class LocalStorage implements Storage {
  private readonly root: string
  constructor(root: string) {
    if (!isAbsolute(root) || /^[/\\]{2}/.test(root)) throw new IntegrityError()
    this.root = resolve(root)
  }
  // Only fixed names and validated components reach these helpers. The configured
  // volume must be private to the writer. Never follow junctions or symlinks.
  private async directory(parts: string[], create = false) {
    let current = parse(this.root).root
    const base = this.root.slice(current.length).split(/[/\\]/).filter(Boolean)
    for (const [index, name] of [...base, ...parts].entries()) {
      current = join(current, name)
      if (create && index >= base.length) {
        try {
          await mkdir(current, { mode: 0o700 })
        } catch (e) {
          if (code(e) !== 'EEXIST') throw e
        }
      }
      const s = await lstat(current)
      if (s.isSymbolicLink() || !s.isDirectory()) throw new IntegrityError()
    }
    return current
  }
  private async object(key: string, create = false) {
    validateKey(key)
    return join(
      await this.directory(['objects', key.slice(0, 2), key.slice(2, 4)], create),
      key + '.webp',
    )
  }
  async stat(key: string) {
    await this.directory([])
    try {
      return { bytes: (await regular(await this.object(key))).size }
    } catch (e) {
      if (code(e) === 'ENOENT') return
      throw e
    }
  }
  private async checked(file: ObjectInfo, signal?: AbortSignal) {
    check(file)
    try {
      return await inspect(await this.object(file.sha256), file, signal)
    } catch (e) {
      if (code(e) === 'ENOENT') throw new Missing()
      throw e
    }
  }
  async verify(file: ObjectInfo, signal?: AbortSignal) {
    const { fd } = await this.checked(file, signal)
    await fd.close()
  }
  async read(file: ObjectInfo, signal?: AbortSignal) {
    const { bytes } = file
    const { fd, parts } = await this.checked(file, signal)
    async function* chunks() {
      for (const [i, digest] of parts.entries()) {
        signal?.throwIfAborted()
        const data = await block(fd, i * blockSize, bytes)
        if (createHash('sha256').update(data).digest('hex') !== digest) throw new IntegrityError()
        yield data
      }
    }
    // close also fires on destroy before the first read.
    const stream = Readable.from(chunks(), { objectMode: false })
    stream.once('close', () => void fd.close().catch(() => {}))
    return stream
  }
  async stage(file: ObjectInfo, input: Readable) {
    check(file)
    const temp = join(
      await this.directory(['staging'], true),
      randomUUID().replaceAll('-', '') + '.part',
    )
    const handle = await open(temp, 'wx', 0o600)
    const abort = async () => {
      await this.directory(['staging'])
      try {
        await unlink(temp)
      } catch (e) {
        if (code(e) !== 'ENOENT') throw e
      }
    }
    try {
      try {
        let bytes = 0
        const hash = createHash('sha256')
        await pipeline(input, async function (source) {
          for await (const data of source) {
            bytes += data.length
            if (bytes > file.bytes) throw new IntegrityError()
            hash.update(data)
            await handle.writeFile(data)
          }
        })
        if (bytes !== file.bytes || hash.digest('hex') !== file.sha256) throw new IntegrityError()
        await handle.sync()
      } finally {
        await handle.close()
      }
      await (await inspect(temp, file)).fd.close()
      return {
        abort,
        commit: async () => {
          try {
            const target = await this.object(file.sha256, true)
            await this.directory(['staging'])
            await (await inspect(temp, file)).fd.close()
            let created = true
            try {
              await link(temp, target)
            } catch (e) {
              if (code(e) !== 'EEXIST') throw e
              created = false
            }
            await this.verify(file)
            return created
          } finally {
            await abort()
          }
        },
      }
    } catch (e) {
      await abort()
      throw e
    }
  }
  private async names(parts: string[]) {
    try {
      return await readdir(await this.directory(parts))
    } catch (e) {
      if (code(e) === 'ENOENT') return []
      throw e
    }
  }
  private async candidate(kind: Candidate['kind'], key: string) {
    if (kind === 'stage' && !temporary.test(key)) throw new IntegrityError()
    const path =
      kind === 'stage' ? join(await this.directory(['staging']), key) : await this.object(key)
    const s = await regular(path)
    return { path, item: { kind, key, stamp: stamp(s), modified: Math.max(s.ctimeMs, s.mtimeMs) } }
  }
  async *inventory() {
    for (const key of await this.names(['staging'])) {
      if (temporary.test(key)) yield (await this.candidate('stage', key)).item
    }
    for (const a of await this.names(['objects'])) {
      if (!shard.test(a)) continue
      for (const b of await this.names(['objects', a])) {
        if (!shard.test(b)) continue
        for (const name of await this.names(['objects', a, b])) {
          if (!/^[a-f0-9]{64}\.webp$/.test(name) || !name.startsWith(a + b)) continue
          yield (await this.candidate('object', name.slice(0, 64))).item
        }
      }
    }
  }
  async remove(candidate: Candidate) {
    const { path, item } = await this.candidate(candidate.kind, candidate.key)
    if (item.stamp !== candidate.stamp || item.modified !== candidate.modified)
      throw new IntegrityError()
    await unlink(path)
  }
}
