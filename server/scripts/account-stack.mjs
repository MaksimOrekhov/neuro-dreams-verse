import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { fixture } from '../test/media-fixture.mjs'
import { createApplication } from '../src/application.ts'
export const fromApp = createRequire(new URL('../../app/package.json', import.meta.url))
const { createServer } = await import(pathToFileURL(fromApp.resolve('vite')))
export const origin = 'http://127.0.0.1:4198'
export function stack(run, configure, data, root) {
  return fixture(
    async (context) => {
      const { runtime, media, sync, query } = context
      assert.ok((await sync({ apply: true })).ready)
      const extension = await configure?.(context)
      let api,
        vite,
        port = 0
      async function stop() {
        await api?.close()
        api = undefined
      }
      async function start() {
        api = await createApplication(
          { ...runtime, media, identity: true, origin, publicationSandbox: !!extension?.modules },
          () => {},
          extension?.modules,
        )
        await api.listen(port, '127.0.0.1')
        port = api.getHttpServer().address().port
      }
      try {
        await start()
        Object.assign(process.env, {
          NDV_ACCOUNT_SYNC: '1',
          NDV_IDENTITY: 'loopback',
          VITE_CATALOG_MODE: 'api',
          NDV_DEV_API: await api.getUrl(),
        })
        vite = await createServer({
          root: resolve('../app'),
          optimizeDeps: { entries: ['index.html'] },
          server: { host: '127.0.0.1', port: 4198, strictPort: true, open: false },
        })
        await vite.listen()
        return await run({ query, start, stop, ...extension })
      } finally {
        await vite?.close()
        await stop()
      }
    },
    data,
    root,
  )
}
