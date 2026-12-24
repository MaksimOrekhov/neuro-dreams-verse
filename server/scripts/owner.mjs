import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Client } from 'pg'
export function owner() {
  const env = process.env
  const native = !['PGHOST', 'PGDATABASE', 'PGUSER', 'PGPORT', 'PGPASSWORD'].some((k) => k in env)
  const config = native
    ? {
        host: '127.0.0.1',
        port: 55479,
        user: 'ndv_ci',
        database: 'ndv',
        password: readFileSync(new URL('../../.local/pg27/pwd', import.meta.url), 'utf8').trim(),
      }
    : {
        host: env.PGHOST,
        port: Number(env.PGPORT),
        user: env.PGUSER,
        database: env.PGDATABASE,
        password: env.PGPASSWORD,
      }
  if (
    (config.host !== '127.0.0.1' &&
      !(config.host === 'db' && env.NDV_COMPOSE_CLI === '1' && config.port === 5432)) ||
    config.database !== 'ndv' ||
    !config.port ||
    !config.password ||
    !config.user ||
    config.user.endsWith('_runtime')
  )
    throw Error('target')
  const client = new Client({ ...config, connectionTimeoutMillis: 3000 })

  return {
    client,
    root:
      env.NDV_MEDIA_ROOT ??
      (native ? fileURLToPath(new URL('../../.local/pg27/media', import.meta.url)) : undefined),
  }
}
