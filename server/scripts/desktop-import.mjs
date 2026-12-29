import { fileURLToPath } from 'node:url'
import { readDesktopStage } from '../../app/scripts/desktop-import.mjs'
import { owner } from './owner.mjs'
import { publishDesktop } from './desktop-db.mjs'

const [directory, action, ...extra] = process.argv.slice(2)
if (!directory || extra.length || !['--verify', '--apply-local'].includes(action))
  throw Error('Expected <stage> or --repository, followed by --verify or --apply-local')

const { snapshot, readFile } =
  directory === '--repository'
    ? await (
        await import('../../app/scripts/desktop-public.mjs')
      ).repository(fileURLToPath(new URL('../../app/desktop/', import.meta.url)))
    : await readDesktopStage(directory)
if (action === '--apply-local') {
  if (process.env.PGHOST !== '127.0.0.1' || process.env.NODE_ENV === 'production')
    throw Error('Explicit local PostgreSQL configuration required')
  const { client } = owner()
  try {
    await client.connect()
    await publishDesktop(client, snapshot, readFile)
  } finally {
    await client.end()
  }
}
console.log(
  JSON.stringify({ action, revision: snapshot.revision, editions: snapshot.editions.length }),
)
