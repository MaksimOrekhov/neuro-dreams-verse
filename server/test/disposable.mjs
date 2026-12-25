import { fixtureLocale } from './fixture-locale.mjs'
import { randomBytes } from 'node:crypto'
import { database, settings } from '../src/bootstrap.ts'
import { migrate, runtimeRole } from '../src/db/migrate.ts'

export async function disposable(run, locale) {
  const config = settings()
  if (
    config.database.database !== 'ndv_test' ||
    !['localhost', '127.0.0.1'].includes(config.database.host)
  )
    throw Error('Use a disposable local ndv_test cluster')
  const name = 'fixture_' + randomBytes(10).toString('hex')
  const password = randomBytes(24).toString('hex')
  // Database creation and teardown can checkpoint on busy Windows disks.
  // Keep the API timeout independent of fixture administration.
  const admin = database({ ...config, database: { ...config.database, query_timeout: 60000 } })
  const connection = { ...config.database, database: name, query_timeout: 60000 }
  const pool = database({ ...config, database: connection })
  const runtime = { ...config, database: { ...connection, user: runtimeRole(name), password } }
  let created = false
  async function upgrade(media = config.media) {
    const client = await pool.connect()
    try {
      await migrate(client, media, password)
    } finally {
      client.release()
    }
  }
  try {
    await admin.query(
      'CREATE DATABASE ' + name + ' TEMPLATE template0' + (locale ? fixtureLocale(locale) : ''),
    )
    created = true
    return await run({ pool, upgrade, runtime })
  } finally {
    await pool.end()
    try {
      if (created) {
        await admin.query('DROP DATABASE ' + name)
        await admin.query('DROP ROLE IF EXISTS ' + runtimeRole(name))
      }
    } finally {
      await admin.end()
    }
  }
}
