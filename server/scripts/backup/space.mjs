import { free, requireSafe } from './vault.mjs'

const MiB = 1024 ** 2
export const reserveBytes = 512 * MiB

// The vault's available blocks already exclude old generations and pending
// transfers. Only charge this capture's additional bytes against free space.
export async function captureSpace(root, media, databaseBytes, objects, options) {
  const {
    dbVolume,
    reserveBytes: reserve = reserveBytes,
    onSpace,
    free: available = free,
  } = options
  const valid = (bytes) => Number.isSafeInteger(bytes) && bytes >= 0
  requireSafe(valid(reserve) && reserve > 0 && valid(databaseBytes), 'space')
  // inspect() has deduplicated the objects in the same PostgreSQL snapshot.
  const mediaBytes = objects.reduce((n, file) => {
    requireSafe(valid(file.bytes), 'space')
    return n + file.bytes
  }, 0)
  // Allow for COPY files, the manifest, directory shards and allocation rounding.
  const metadata = 2 * MiB + objects.length * 16384
  const estimatedBytes = databaseBytes + mediaBytes + metadata
  requireSafe(valid(estimatedBytes + reserve), 'space')
  let remaining = mediaBytes
  async function check(next) {
    const requiredBytes = reserve + metadata + remaining + next
    requireSafe(valid(requiredBytes), 'space')
    const [vaultFree, mediaFree, databaseFree] = await Promise.all([
      available(root),
      available(media),
      dbVolume ? available(dbVolume) : null,
    ])
    requireSafe(
      valid(vaultFree) && valid(mediaFree) && (!dbVolume || valid(databaseFree)),
      'space_probe',
    )
    // Media is a read-only source. An almost full *separate* media volume
    // warrants a warning, but saving its contents does not consume that space.
    const dbLow = databaseFree !== null && databaseFree <= reserve
    onSpace?.({
      reserveBytes: reserve,
      databaseBytes,
      mediaBytes,
      estimatedBytes,
      vaultFree,
      mediaFree,
      databaseFree,
      requiredBytes,
      low: dbLow || mediaFree <= reserve || vaultFree - requiredBytes < reserve,
    })
    requireSafe(!dbLow, 'space_database')
    requireSafe(vaultFree > requiredBytes, 'space')
    return vaultFree - requiredBytes
  }
  await check(databaseBytes)
  let credit = 0
  return {
    // pg_database_size is an estimate, not an upper bound on text COPY.
    // Refresh at least every MiB and never spend more than the last reading.
    async beforeChunk(bytes) {
      requireSafe(valid(bytes), 'space')
      if (credit < bytes) credit = Math.min(await check(bytes), Math.max(0, MiB - bytes))
      else credit -= bytes
    },
    async beforeObject(bytes) {
      requireSafe(valid(bytes) && bytes <= remaining, 'space')
      await check(0)
      remaining -= bytes
    },
    async beforeManifest(bytes) {
      requireSafe(remaining === 0 && valid(bytes), 'space')
      await check(bytes)
    },
  }
}
