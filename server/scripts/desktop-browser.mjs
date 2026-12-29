import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkProjections } from '../../app/scripts/desktop-journey.mjs'
import { importDesktopEdition, readDesktopStage } from '../../app/scripts/desktop-import.mjs'
import { fixture } from '../test/media-fixture.mjs'
import { publishDesktop } from './desktop-db.mjs'

const root = fileURLToPath(new URL('../../app/', import.meta.url))
const input = join(root, 'fixtures/desktop/edition.json')

// Do not mutate dist or the Pages artifact. Both static builds are served at
// one origin to exercise rollback against exactly the same browser storage.
function build(outDir, stage, api = false) {
  execFileSync(
    process.execPath,
    [
      join(root, 'node_modules/vite/bin/vite.js'),
      'build',
      '--mode',
      api ? 'origin' : 'production',
      '--outDir',
      outDir,
      '--logLevel',
      'warn',
    ],
    {
      cwd: root,
      stdio: 'inherit',
      env: {
        ...process.env,
        NDV_DESKTOP_STAGE: api ? '' : stage,
        VITE_DESKTOP_WALLPAPERS: String(api || Boolean(stage)),
        VITE_DESKTOP_SOURCE: '',
        VITE_CATALOG_MODE: api ? 'migration' : 'static',
      },
    },
  )
}

async function check({ start, sync, client }, dir) {
  const stage = join(dir, 'private')
  const site = join(dir, 'site')
  const first = await importDesktopEdition(stage, input)
  assert.deepEqual(await importDesktopEdition(stage, input), first)
  const { snapshot, readFile } = await readDesktopStage(stage)
  assert.deepEqual(
    snapshot.editions[0].works.map((w) => w.content),
    ['character', 'scenery'],
  )
  assert.ok((await sync({ apply: true })).ready)
  await publishDesktop(client, snapshot, readFile)
  const api = await start()
  build(join(site, 'enabled'), stage)
  build(join(site, 'disabled'), '')
  build(join(site, 'origin'), '', true)
  for (const name of ['disabled', 'origin'])
    assert.ok(!(await readdir(join(site, name))).includes('desktop'))

  await checkProjections(site, api, snapshot)
}

const dir = await mkdtemp(join(tmpdir(), 'ndv-launch-'))
try {
  await fixture((context) => check(context, dir))
} finally {
  await rm(dir, { recursive: true, force: true, maxRetries: 3 })
}
