import { createInterface } from 'node:readline/promises'
import { tmpdir } from 'node:os'
import { origin, stack } from './account-stack.mjs'

// fixture() allocates a fresh database and private media root. Never use a named gallery.
Object.assign(process.env, {
  PGHOST: '127.0.0.1',
  PGDATABASE: 'ndv_test',
  NDV_MEDIA_ROOT: tmpdir(),
  NDV_BIND: '127.0.0.1',
})
await stack(async ({ stop, start }) => {
  const terminal = createInterface({ input: process.stdin, output: process.stdout })
  let online = true
  try {
    console.log('Disposable gallery at ' + origin + ' · Use a clean browser profile.')
    for (;;) {
      const command = await terminal.question(
        'Enter toggles the API. Type q and Enter to clean up and exit. ',
      )
      if (command.trim() === 'q') break
      if (online) await stop()
      else await start()
      online = !online
      console.log(
        online ? 'API restored. Focus the gallery to sync.' : 'API offline. Vite is still running.',
      )
    }
  } finally {
    terminal.close()
  }
})
