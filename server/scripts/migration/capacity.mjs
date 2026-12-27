import { stat, statfs } from 'node:fs/promises'
import { resolve } from 'node:path'
import { hash } from '../catalog/source.mts'

// stat follows bind mounts and junctions. libuv reports the volume serial
// number and file ID on Windows, st_dev and st_ino on Unix.
async function identity(path) {
  const s = await stat(path, { bigint: true })
  if (!s.isDirectory() || s.dev <= 0n || s.ino <= 0n) return null
  return { device: String(s.dev), directory: String(s.ino) }
}
async function available(path) {
  const s = await statfs(path, { bigint: true })
  return s.bsize * s.bavail
}
async function probe(read, path) {
  if (!path) return null
  try {
    return await read(path)
  } catch {
    return null
  }
}

// Never turn potentially different paths into proof of independent capacity.
// Bind a reviewed plan to the actual roots, without exposing OS identifiers.
export async function volumes({ media, dbVolume, fsIdentity = identity }) {
  const [m, d] = await Promise.all([probe(fsIdentity, media), probe(fsIdentity, dbVolume)])
  const storageLayout =
    !m?.device || !d?.device ? 'unknown' : m.device === d.device ? 'shared' : 'separate'
  const root = (path, info) => (path ? [resolve(path), info] : null)
  return { storageLayout, binding: hash([root(media, m), root(dbVolume, d)]) }
}

function bytes(value) {
  if (typeof value !== 'bigint' && !Number.isSafeInteger(value)) return null
  return value >= 0 ? BigInt(value) : null
}
const json = (n) =>
  n === null ? null : n > BigInt(Number.MAX_SAFE_INTEGER) ? String(n) : Number(n)

export async function capacity({ media, dbVolume, free = available }, disk) {
  const { storageLayout } = disk
  const [m, d] = (await Promise.all([probe(free, media), probe(free, dbVolume)])).map(bytes)
  const files = bytes(disk.mediaBytes)
  const database = bytes(disk.databaseEstimate)
  if (files === null || database === null) throw Error('invalid_budget')
  const known = storageLayout !== 'unknown' && d !== null
  const combined = files + database
  const mediaMinimum = known && storageLayout === 'separate' ? files : combined
  const dbMinimum = storageLayout === 'shared' ? combined : database
  const conflicts = []
  if (m === null) conflicts.push('media_capacity_unavailable')
  if ((m !== null && m < mediaMinimum) || (d !== null && d < dbMinimum))
    conflicts.push('insufficient_space')
  return {
    conflicts,
    warnings: known ? [] : ['confirm_database_space_separately'],
    capacity: {
      storageLayout,
      media: {
        requiredBytes: json(files),
        availableBytes: json(m),
        minimumBytes: json(mediaMinimum),
      },
      database: {
        requiredBytes: json(database),
        availableBytes: json(d),
        minimumBytes: json(dbMinimum),
      },
      sufficient: conflicts.length ? false : known ? true : null,
    },
  }
}
