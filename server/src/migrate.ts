import { database, settings } from './bootstrap'
import { migrate } from './db/migrate'

async function start() {
  const config = settings()
  const password = process.env.NODE_ENV === 'production' ? null : process.env.NDV_RUNTIME_PASSWORD
  if (password !== null && (!password || password === config.database.password))
    throw Error('Missing separate runtime password')
  const pool = database({ ...config, database: { ...config.database, query_timeout: 60000 } })
  try {
    const client = await pool.connect()
    try {
      await migrate(client, config.media, password)
      console.log('Catalog schema ready')
      if (password === null) {
        const { maxRSS, userCPUTime, systemCPUTime } = process.resourceUsage()
        console.log(JSON.stringify({ maxRSS, cpuUs: userCPUTime + systemCPUTime }))
      }
    } finally {
      client.release()
    }
  } finally {
    await pool.end()
  }
}

start().catch((error) => {
  const reason =
    error.code === '28P01'
      ? 'Check the password used to initialize this volume.'
      : error.code === '2BP01'
        ? 'Cannot revoke dependent grants. Review runtime role grants before retrying.'
        : error.cause?.message?.startsWith('Missing retired release numbers')
          ? 'Missing retired release numbers. See docs/backend/database.md.'
          : error.message?.startsWith('Incompatible') ||
              error.message?.startsWith('Unexpected runtime privileges:')
            ? error.message
            : 'Check PostgreSQL, volume compatibility and media directory permissions.'
  console.error('Local migration failed.', reason)
  process.exitCode = 1
})
