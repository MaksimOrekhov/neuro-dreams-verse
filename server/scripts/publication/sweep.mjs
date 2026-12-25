import { hash } from '../catalog/source.mts'
import { assertIdentity } from '../../src/media/storage.ts'
import { requireState, valid } from './candidate.mjs'

// The caller holds the exclusive maintenance lease across inventory and deletion.
export async function sweep(query, store, storage, { grace = 86400000, confirm } = {}) {
  valid(Number.isSafeInteger(grace) && grace >= 0)
  const refs = `select sha256,'retained' as reason from media_files union all
select unnest(staged),'active' from rehearsal where result is null and not cancelled and expires>now()`
  const protectedKeys = new Map((await query(refs)).rows.map((r) => [r.sha256, r.reason]))
  const reasons = { active: 0, retained: 0, recent: 0 }
  const items = []
  let found = 0,
    bytes = 0
  for await (const item of store.inventory()) {
    found++
    const protectedBy = item.kind === 'object' && protectedKeys.get(item.key)
    if (protectedBy) reasons[protectedBy]++
    else if (item.modified > Date.now() - grace) reasons.recent++
    else {
      items.push(item)
      bytes +=
        item.kind === 'object'
          ? ((await store.stat(item.key))?.bytes ?? 0)
          : Number(item.stamp.split(':')[2])
    }
  }
  items.sort((a, b) => a.key.localeCompare(b.key))
  const token = hash([storage, grace, items])
  let removed = 0
  await assertIdentity(store, storage)
  if (confirm !== undefined) {
    requireState(confirm === token)
    for (const item of items) {
      requireState(
        !(await query('select 1 from (' + refs + ') x where sha256=$1', [item.key])).rowCount,
      )
      try {
        await store.remove(item, storage)
        removed++
      } catch (e) {
        if (e.code !== 'ENOENT') throw e
      }
    }
  }
  return {
    found,
    candidates: items.length,
    protected: found - items.length,
    reasons,
    bytes,
    token,
    removed,
  }
}
