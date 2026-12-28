import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { disposable } from '../disposable.mjs'
import { createApplication } from '../../src/application.ts'
import { publishDesktop } from '../../scripts/desktop-db.mjs'
import {
  importDesktopEdition,
  readDesktopStage,
  withdrawDesktopWork,
} from '../../../app/scripts/desktop-import.mjs'
import { desktopAssets } from '../../../app/scripts/desktop-static.mjs'

test('one verified Desktop stage feeds the same JSON and exact files to Pages and PostgreSQL', () =>
  disposable(async ({ pool, upgrade, runtime }) => {
    await upgrade()
    const app = await createApplication(runtime, () => {})
    const dir = await mkdtemp(join(tmpdir(), 'ndv-parity-'))
    const client = await pool.connect()
    try {
      await app.listen(0, '127.0.0.1')
      const base = (await app.getUrl()) + '/api/v1/desktop/'
      const fixture = fileURLToPath(
        new URL('../../../app/fixtures/desktop/edition.json', import.meta.url),
      )
      const first = await importDesktopEdition(dir, fixture)
      for (const step of [0, ...first.editions[0].release.members]) {
        if (step) await withdrawDesktopWork(dir, step)
        const files = new Map()
        await desktopAssets(dir, (path, body) => files.set(path, body))
        const { snapshot, readFile } = await readDesktopStage(dir)
        await publishDesktop(client, snapshot, readFile)
        const remote = await fetch(base + 'catalog')
        assert.equal(remote.status, 200)
        assert.deepEqual(await remote.json(), JSON.parse(files.get('desktop/catalog.json')))
        files.delete('desktop/catalog.json')
        assert.equal(files.size, step === 0 ? 9 : step === first.editions[0].release.cover ? 4 : 0)
        for (const [path, data] of files) {
          const res = await fetch(base + path.slice('desktop/'.length))
          assert.equal(res.status, 200)
          assert.deepEqual(Buffer.from(await res.arrayBuffer()), data)
        }
      }
    } finally {
      client.release()
      await app.close()
      await rm(dir, { recursive: true, force: true })
    }
  }))
