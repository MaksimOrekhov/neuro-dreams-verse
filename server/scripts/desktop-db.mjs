import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { validatePublicDesktop } from '../../app/scripts/desktop-import.mjs'

async function reserve(client, kind, { id, slug }, owner = null) {
  const result = await client.query(
    `insert into desktop_identities(kind,public_id,slug,owner) values ($1,$2,$3,$4)
     on conflict (kind,public_id) do nothing`,
    [kind, String(id), slug, owner],
  )
  if (!result.rowCount) {
    const current = await client.query(
      'select slug,owner from desktop_identities where kind=$1 and public_id=$2',
      [kind, String(id)],
    )
    if (current.rows[0]?.slug !== slug || current.rows[0].owner !== owner)
      throw Error('Desktop identity changed')
  }
}

// The caller passes a pinned administrative client and a verified local staging reader.
// Recheck the exact bytes handed to PostgreSQL, including on a same-revision repair.
export async function publishDesktop(client, input, readFile) {
  const snapshot = structuredClone(input)
  const { revision, editions } = snapshot
  if (
    Object.keys(snapshot).length !== 3 ||
    snapshot.schemaVersion !== 1 ||
    typeof revision !== 'string' ||
    !/^[1-9][0-9]{0,18}$/.test(revision) ||
    BigInt(revision) > 9223372036854775807n
  )
    throw Error('Invalid Desktop revision or schema')
  validatePublicDesktop(editions)
  await client.query('BEGIN')
  try {
    await client.query("set local search_path=public,pg_temp; set local lock_timeout='45s'")
    await client.query('select pg_advisory_xact_lock(25001)')
    await client.query('select pg_advisory_xact_lock(25002)')
    const {
      rows: [current],
    } = await client.query('select revision::text, snapshot from desktop_publication')
    const retry = revision === current?.revision
    if (current && BigInt(current.revision) > BigInt(revision))
      throw Error('Stale Desktop revision')
    if (retry && !isDeepStrictEqual(current.snapshot, snapshot))
      throw Error('Conflicting Desktop revision')
    const hashes = new Set()
    for (const edition of editions) {
      await reserve(client, 'releases', edition.release)
      for (const work of edition.works) {
        await reserve(client, 'works', work, edition.release.id)
        for (const file of [work.thumb, work.preview, ...Object.values(work.downloads)]) {
          const data = await readFile({ ...file })
          if (
            !Buffer.isBuffer(data) ||
            data.length !== file.bytes ||
            createHash('sha256').update(data).digest('hex') !== file.sha256
          )
            throw Error('Desktop media integrity mismatch')
          await client.query(
            `insert into desktop_media(sha256, format, bytes)
            values ($1,$2,$3) on conflict (sha256) do update
            set bytes=excluded.bytes, format=excluded.format
            where desktop_media.bytes <> excluded.bytes or desktop_media.format <> excluded.format`,
            [file.sha256, file.format, data],
          )
          hashes.add(file.sha256)
        }
      }
    }
    await client.query('delete from desktop_media where not (sha256 = any($1::text[]))', [
      [...hashes],
    ])
    if (!retry)
      await client.query(
        `insert into desktop_publication(revision,snapshot)
      values ($1,$2) on conflict (singleton) do update
      set snapshot=excluded.snapshot, revision=excluded.revision`,
        [revision, snapshot],
      )
    await client.query('COMMIT')
    return { revision, retry }
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  }
}
