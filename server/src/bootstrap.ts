import { hashes } from './db/plan'
import { Pool } from 'pg'
import { access, constants, stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { readFileSync } from 'node:fs'

export function filePassword(path: string) {
  const raw = readFileSync(path, 'utf8')
  if (!/^[0-9a-f]{64}\n?$/.test(raw)) throw Error('Invalid database credential file')
  return raw.trim()
}

export function settings(env = process.env) {
  const production = env.NODE_ENV === 'production'
  if (production && env.NDV_IDENTITY && env.NDV_IDENTITY !== 'off')
    throw Error('Invalid NDV_IDENTITY')
  if (production && (!env.PGPASSWORD_FILE || env.PGPASSWORD !== undefined))
    throw Error('Require database credential file')
  const password = production ? filePassword(env.PGPASSWORD_FILE!) : env.PGPASSWORD
  if (!password?.trim()) throw Error('Missing local setting: PGPASSWORD')
  for (const name of ['PGHOST', 'PGPORT', 'PGDATABASE', 'PGUSER', 'NDV_MEDIA_ROOT']) {
    if (!env[name]?.trim()) throw Error('Missing local setting: ' + name)
  }
  const port = parsePort(env.PGPORT!, 'PGPORT')
  const webPort = parsePort(env.NDV_WEB_PORT ?? '5173', 'NDV_WEB_PORT')
  const bind = env.NDV_BIND ?? '127.0.0.1'
  if (!['127.0.0.1', '0.0.0.0'].includes(bind)) throw Error('Invalid NDV_BIND')
  const identity = env.NDV_IDENTITY ?? 'off'
  if (
    !['off', 'loopback'].includes(identity) ||
    (identity === 'loopback' && (bind !== '127.0.0.1' || env.NODE_ENV === 'production'))
  )
    throw Error('Invalid NDV_IDENTITY')
  const protocol = env.NDV_WEB_PROTOCOL ?? 'http'
  if (!['http', 'https'].includes(protocol)) throw Error('Invalid NDV_WEB_PROTOCOL')
  const media = env.NDV_MEDIA_ROOT!
  if (!isAbsolute(media)) throw Error('NDV_MEDIA_ROOT must be an absolute path')
  return {
    media,
    bind,
    identity: identity === 'loopback',
    origin: new URL(protocol + '://127.0.0.1:' + webPort).origin,
    database: {
      host: env.PGHOST,
      port,
      user: env.PGUSER,
      database: env.PGDATABASE,
      password,
      max: 4,
      connectionTimeoutMillis: 1500,
      query_timeout: 2000,
    },
  }
}

function parsePort(value: string, key: string) {
  if (!/^[1-9]\d{0,4}$/.test(value) || Number(value) > 65535) throw Error('Invalid ' + key)
  return Number(value)
}

export type Config = ReturnType<typeof settings> & { publicationSandbox?: boolean }
export function database(config = settings()) {
  const pool = new Pool(config.database)
  // A checked-out pg client emits a socket error as well as rejecting the
  // active query. The pool's idle listener alone cannot handle that event.
  pool.on('connect', (client) =>
    client.on('error', () => console.error('PostgreSQL connection interrupted')),
  )
  pool.on('error', () => console.error('Idle PostgreSQL connection lost'))
  return pool
}

// The infrastructure marker is independent of Drizzle domain migrations.
export async function assertReady(pool: Pick<Pool, 'query'>, media: string) {
  const { rows } = await pool.query('SELECT version FROM ndv_bootstrap')
  if (rows.length !== 1 || rows[0].version !== 1) {
    throw Error('Incompatible bootstrap version. Check the PostgreSQL volume and migration logs.')
  }
  const journal = await pool.query(
    'SELECT version,hash FROM public.ndv_migrations ORDER BY version',
  )
  if (
    journal.rows.length !== hashes.length ||
    journal.rows.some((row, i) => row.version !== i + 1 || row.hash !== hashes[i])
  )
    throw Error('Incompatible catalog migration history')
  await pool.query('SELECT w.id,r.id FROM public.works w, public.releases r LIMIT 0')
  if (!(await stat(media)).isDirectory()) throw Error('Invalid media directory')
  await access(media, constants.R_OK | constants.X_OK)
}
