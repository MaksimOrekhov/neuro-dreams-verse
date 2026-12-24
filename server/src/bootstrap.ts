import { Pool } from 'pg'
import { access, constants, stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'

export function settings(env = process.env) {
  for (const name of ['PGHOST', 'PGPORT', 'PGDATABASE', 'PGUSER', 'PGPASSWORD', 'NDV_MEDIA_ROOT']) {
    if (!env[name]?.trim()) throw Error('Missing local setting: ' + name)
  }
  const port = Number(env.PGPORT)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid PGPORT')
  const media = env.NDV_MEDIA_ROOT!
  if (!isAbsolute(media)) throw Error('NDV_MEDIA_ROOT must be an absolute path')
  return {
    media,
    database: {
      host: env.PGHOST,
      port,
      user: env.PGUSER,
      database: env.PGDATABASE,
      password: env.PGPASSWORD,
      max: 4,
      connectionTimeoutMillis: 1500,
      query_timeout: 2000,
    },
  }
}

export function database() {
  const pool = new Pool(settings().database)
  pool.on('error', () => console.error('Idle PostgreSQL connection lost'))
  return pool
}

// The infrastructure marker is independent of future Drizzle domain migrations.
export async function assertReady(pool: Pick<Pool, 'query'>, media: string) {
  const { rows } = await pool.query('SELECT version FROM ndv_bootstrap')
  if (rows.length !== 1 || rows[0].version !== 1) {
    throw Error('Incompatible bootstrap version. Check the PostgreSQL volume and migration logs.')
  }
  if (!(await stat(media)).isDirectory()) throw Error('Invalid media directory')
  await access(media, constants.R_OK | constants.W_OK | constants.X_OK)
}
