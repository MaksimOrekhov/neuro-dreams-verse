import { Pool } from 'pg'
import { Storage } from './operations/operations.module'
import { createApplication } from './application'
import { settings } from './bootstrap'

async function start() {
  const config = settings()
  const pools: Pool[] = []
  const app = await createApplication(config, (event) =>
    console.log(
      JSON.stringify({
        ...event,
        method: ['GET', 'HEAD', 'POST', 'OPTIONS'].includes(event.method) ? event.method : 'OTHER',
        pools: pools.map((p) => ({
          total: p.totalCount,
          idle: p.idleCount,
          waiting: p.waitingCount,
          max: p.options.max,
          saturated: p.waitingCount > 0,
        })),
        at: new Date().toISOString(),
        operation: 'http',
        code: event.status,
        level: event.status >= 500 ? 'error' : event.status >= 400 ? 'warn' : 'info',
        category: event.status >= 500 ? 'server' : event.status >= 400 ? 'request' : null,
      }),
    ),
  )
  pools.push(...app.get(Storage, { each: true }).map((s) => s.pool))
  if (config.identity) pools.push(...app.get(Pool, { each: true }))
  app.enableShutdownHooks(['SIGINT', 'SIGTERM'])
  await app.listen(3000, config.bind)
}

start().catch((error) => {
  const message =
    error instanceof Error &&
    /^(Missing local setting: |Invalid (PGPORT|NDV_)|NDV_MEDIA_ROOT must)/.test(error.message)
      ? error.message
      : 'Check configuration and port 3000.'
  console.error('API startup failed.', message)
  process.exitCode = 1
})
