import { assertReady, database, settings } from './bootstrap'

async function migrate() {
  const pool = database()
  try {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query('SELECT pg_advisory_xact_lock(25001)')
      await client.query(`
        CREATE TABLE IF NOT EXISTS ndv_bootstrap (
          singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
          version integer NOT NULL,
          initialized_at timestamptz NOT NULL DEFAULT now()
        )
      `)
      await client.query('INSERT INTO ndv_bootstrap(version) VALUES (1) ON CONFLICT DO NOTHING')
      await assertReady(client, settings().media)
      await client.query('COMMIT')
      console.log('Local storage ready at bootstrap version 1')
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  } finally {
    await pool.end()
  }
}

migrate().catch((error) => {
  const reason =
    error.code === '28P01'
      ? 'Check the password used to initialize this volume.'
      : error.message?.startsWith('Incompatible bootstrap')
        ? error.message
        : 'Check PostgreSQL, volume compatibility and media directory permissions.'
  console.error('Local migration failed.', reason)
  process.exitCode = 1
})
