import { join } from 'node:path'
import { rename } from 'node:fs/promises'
import { digest, requireSafe, requireIdleTransfers, exists } from '../backup/vault.mjs'
import { history, pin, bounded, scratch, validateRemote } from './store.mjs'

const week = (iso) => {
  const date = new Date(iso)
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7))
  return date.toISOString().slice(0, 10)
}
// Records are ordered newest first. Protect the newest completed restore regardless of age.
export function plan(records, drilled) {
  requireSafe(
    records.length > 0 && records.every((r) => r.storage === records[0].storage),
    'mixed_storage',
  )
  const kept = new Set([records[0], ...records.filter((r) => r.index.id === drilled)])
  for (const [limit, bucket] of [
    [7, (s) => s.slice(0, 10)],
    [4, week],
    [3, (s) => s.slice(0, 7)],
  ]) {
    const seen = new Set()
    for (const r of records) {
      const key = bucket(r.created)
      if (!seen.has(key)) kept.add(r)
      seen.add(key)
      if (seen.size === limit) break
    }
  }
  const live = new Set([...kept].flatMap((r) => r.index.blobs.map((f) => f.sha256)))
  const candidates = records.filter((r) => !kept.has(r))
  const blobs = [...new Set(candidates.flatMap((r) => r.index.blobs.map((f) => f.sha256)))].filter(
    (h) => !live.has(h),
  )
  const ids = candidates.map((r) => r.index.id)
  return {
    ids,
    objects: blobs.map((h) => h + '.age'),
    protected: drilled ?? null,
    token: digest(JSON.stringify([records.map(pin), drilled, ids, blobs])),
  }
}
// Custodian only. Pause the writer before planning. Never infer ownership from a prefix alone.
export async function retire(root, remote, storage, confirmation) {
  await requireIdleTransfers(root)
  const records = await history(root, storage)
  const markers = records.map((r) => r.index.id + '.json').sort()
  const check = async () =>
    requireSafe(
      JSON.stringify(await remote.markers()) === JSON.stringify(markers),
      'marker_inventory',
    )
  await check()
  let drilled
  const latest = join(root, 'latest-drill.json')
  if (await exists(latest)) {
    const proof = JSON.parse(await bounded(latest, 1024))
    const record = records.find((r) => r.index.id === proof.id)
    requireSafe(record && proof.storage === storage && proof.pin === pin(record), 'drill_binding')
    requireSafe(
      (await bounded(join(root, proof.id + '.proof'), 128)) === proof.pin,
      'drill_binding',
    )
    drilled = proof.id
  } else
    for (const record of records) {
      const path = join(root, record.index.id + '.proof')
      if (await exists(path)) {
        requireSafe((await bounded(path, 128)) === pin(record), 'drill_binding')
        drilled = record.index.id
        break
      }
    }
  const result = plan(records, drilled)
  if (confirmation === undefined) return result
  requireSafe(drilled && result.token === confirmation, 'confirmation')
  for (const record of records) await scratch(root, (dir) => validateRemote(remote, dir, record))
  await check()
  for (const id of result.ids) {
    await remote.remove(id + '.json')
    markers.splice(markers.indexOf(id + '.json'), 1)
    await rename(join(root, id + '.receipt'), join(root, id + '.retired'))
  }
  // Failures above leave extra ciphertext. A surviving marker never loses a dependency.
  await check()
  for (const name of result.objects) await remote.remove(name)
  return { ...result, removed: result.ids.length }
}
