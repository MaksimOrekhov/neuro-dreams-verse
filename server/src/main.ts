import { createApplication } from './application'
import { settings } from './bootstrap'

async function start() {
  const config = settings()
  const app = await createApplication(config, (event) => console.log(JSON.stringify(event)))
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
