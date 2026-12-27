// Run from the repository root. Only a disposable tracked-file copy is edited.
import { milestone } from './gallery-milestone.mjs'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { createServer } from 'node:net'

const { chromium } = createRequire(new URL('../app/package.json', import.meta.url))(
  '@playwright/test',
)
const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0')
const project = 'ndvtest' + randomBytes(6).toString('hex')
const directory = mkdtempSync(join(tmpdir(), 'NDV Галерея '))
const probe = createServer()
await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve))
const port = probe.address().port
await new Promise((resolve) => probe.close(resolve))
const url = 'http://127.0.0.1:' + port
const env = { ...process.env, VITE_CATALOG_MODE: 'api', NDV_WEB_PORT: String(port) }
for (const name of Object.keys(env)) {
  if (name.startsWith('COMPOSE_') || name === 'NDV_DB_PASSWORD' || name === 'NDV_RUNTIME_PASSWORD') delete env[name]
}
function compose(...args) {
  return execFileSync('docker', ['compose', '-p', project, '-f', 'compose.yaml', ...args], {
    cwd: directory,
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  }).trim()
}
const up = () => compose('up', '--build', '--wait', '--wait-timeout', '180')
const sql = (query) =>
  compose(
    'exec',
    '-T',
    'db',
    'psql',
    '-U',
    'ndv',
    '-d',
    'ndv',
    '-At',
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    query,
  )
const api = (...args) => compose('exec', '-T', 'api', ...args)
function replace(path, before, after) {
  const file = join(directory, path)
  const original = readFileSync(file, 'utf8')
  assert.ok(original.includes(before))
  writeFileSync(file, original.replace(before, after))
}
async function waitForStatus(path, expected) {
  for (let i = 0; i < 60; i++) {
    try {
      const response = await fetch(url + path, { signal: AbortSignal.timeout(1500) })
      if (response.ok && (await response.json()).status === expected) return
    } catch {
      /* The watcher may be restarting Nest. */
    }
    await delay(500)
  }
  throw Error('Timed out waiting for ' + path + ' ' + expected)
}
let started = false
try {
  for (const name of files) {
    if (
      !/^(app\/|server\/|scripts\/|Dockerfile$|\.dockerignore$|compose(.media)?.yaml$|\.env\.example$)/.test(
        name,
      )
    )
      continue
    if (name.startsWith('app/e2e/')) continue
    mkdirSync(dirname(join(directory, name)), { recursive: true })
    copyFileSync(name, join(directory, name))
  }
  assert.throws(() => compose('config', '--quiet'), /Command failed/)
  execFileSync(process.execPath, ['scripts/init-local.mjs'], { cwd: directory })
  compose('config', '--quiet')
  const config = JSON.parse(compose('config', '--format', 'json'))
  assert.notEqual(config.services.api.environment.PGPASSWORD, config.services.db.environment.POSTGRES_PASSWORD)
  assert.equal(config.services.api.environment.PGUSER, 'ndv_runtime')
  for (const service of ['db', 'api', 'migrate'])
    assert.equal(config.services[service].ports?.length ?? 0, 0)
  for (const name of Object.values(config.volumes)) assert.ok(name.name.startsWith(project + '_'))
  // These must not travel into either image, even under allowed parent directories.
  for (const component of ['app', 'server']) {
    for (const file of ['.env', 'example.dump', 'uploads/source.png', 'node_modules/host-only']) {
      const path = join(directory, component, file)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, 'test fixture')
    }
  }
  started = true
  up()
  console.log('Stack healthy on an isolated project with spaces and Unicode in the path')
  await waitForStatus('/health/ready', 'ready')
  const contract = await fetch(url + '/api/v1/capabilities')
  assert.equal((await contract.json()).version, 'v1')
  assert.ok(contract.headers.get('x-request-id'))
  assert.equal((await fetch(url + '/api/v1/capabilities?unexpected=true')).status, 400)
  assert.equal(compose('port', 'web', '5173'), '127.0.0.1:' + port)
  assert.equal(sql('SELECT version FROM ndv_bootstrap'), '1')
  for (const service of ['api', 'web']) {
    compose(
      'exec',
      '-T',
      service,
      'sh',
      '-c',
      'test ! -e .env && test ! -e example.dump && test ! -e uploads/source.png && test ! -e node_modules/host-only',
    )
  }
  console.log('Private files excluded and volume names isolated')
  console.log(api('npm', 'run', 'build'))
  console.log(api('npm', 'test'))
  const mediaCommand = (script, ...flags) => JSON.parse(
    compose('-f', 'compose.media.yaml', 'run', '--rm', '--no-deps', 'migrate',
      'npm', 'run', '--silent', script, '--', '--json', ...flags)
  )
  assert.ok(mediaCommand('catalog:import', '--apply').canApply)
  assert.equal(mediaCommand('media:init').result, 'initialized')
  const plan = mediaCommand('media:sync', '--dry-run')
  assert.equal(plan.ready, false)
  assert.ok(mediaCommand('media:sync', '--apply', '--expect=' + plan.token).ready)
  assert.ok(mediaCommand('media:verify').ready)
  const catalog = await fetch(url + '/api/v1/catalog')
  assert.equal(catalog.status, 200)
  assert.ok((await catalog.json()).catalog.works.length)
  const conditional = { headers: { 'If-None-Match': catalog.headers.get('etag') } }
  assert.equal((await fetch(url + '/api/v1/catalog', conditional)).status, 304)
  assert.equal(mediaCommand('media:cleanup', '--dry-run').removed, 0)
  assert.throws(() => api('sh', '-c', 'echo invalid > /data/media/.ndv-media'))
  const thumb = '/media/v1/0-thumb-1-' + sql("select sha256 from published_media join asset_versions using(work_id,role,version) join media_files using(object_key) where work_id=0 and role='thumb'") + '.webp'
  assert.equal((await fetch(url+thumb)).status,200)
  const gallery = await chromium.launch()
  try {
    await milestone(await gallery.newPage(), url, {
      invalidate: () => sql('UPDATE works SET title=title WHERE id=0'),
      sync: () => assert.ok(mediaCommand('media:sync', '--apply').ready),
      stop: () => compose('stop', 'api'),
      start: async () => {
        compose('start', 'api')
        await waitForStatus('/health/ready', 'ready')
      }
    })
  } finally {
    await gallery.close()
  }
  sql("INSERT INTO themes(id) VALUES ('Smoke')")
  assert.equal((await fetch(url + '/api/v1/catalog', conditional)).status, 503)
  sql(`INSERT INTO works(id,slug,title,theme,published_at,alt,tint,hair,light,portrait_x,portrait_y,landscape_x,landscape_y)
    VALUES (20000,'test','Test','Smoke',current_date,'Test','#123456','Black','Soft',0,100,33,66);
    INSERT INTO releases(id,slug,title,theme,published_at,number,description,cover)
    VALUES ('Smoke','smoke','Smoke','Smoke',current_date,999,'Fixture',20000);
    INSERT INTO release_members VALUES ('Smoke',20000,'Smoke',0)`)
  sql("DELETE FROM releases WHERE id='Smoke'")
  sql('GRANT UPDATE ON works TO ndv_runtime')
  sql('CREATE TABLE ndv_test (id integer PRIMARY KEY); INSERT INTO ndv_test VALUES (25)')
  assert.throws(()=>api('sh','-c','echo forbidden > /data/media/smoke'))
  compose('run','--rm','--no-deps','migrate','sh','-c','echo persisted > /data/media/smoke')
  assert.equal((await fetch(url+'/media/v1/unknown')).status,404)
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    await page.goto(url)
    await page.locator('h1').first().waitFor()
    await page.evaluate(() => {
      window.ndvProbe = true
    })
    replace('app/src/moonlight/App.vue', '<template>', '<template>\n  <div id="ndv-probe">Vue reload</div>')
    await page.locator('#ndv-probe').waitFor()
    assert.equal(
      await page.evaluate(() => window.ndvProbe),
      true,
      'Expected Vue HMR without page reload',
    )
    console.log('Vue HMR passed')
  } finally {
    await browser.close()
  }
  replace('server/src/operations/operations.module.ts', "'alive'", "'reloaded'")
  await waitForStatus('/health/live', 'reloaded')
  console.log('Nest watcher passed')
  compose('down')
  up()
  assert.equal(sql("SELECT id FROM themes WHERE id='Smoke'"), 'Smoke')
  assert.equal(sql("SELECT release_number FROM catalog_identities WHERE kind='releases' AND public_id='Smoke'"), '999')
  assert.equal((await fetch(url+thumb)).status,200)
  assert.equal(sql("SELECT has_table_privilege('ndv_runtime','works','UPDATE')"), 'f')
  assert.equal(sql('SELECT id FROM ndv_test'), '25')
  assert.equal(api('cat', '/data/media/smoke'), 'persisted')
  sql('UPDATE ndv_bootstrap SET version = 999')
  assert.equal((await fetch(url + '/health/ready')).status, 503)
  compose('down')
  assert.throws(up, /Command failed/)
  assert.match(compose('logs', 'migrate'), /Incompatible bootstrap version/)
  assert.equal(sql('SELECT version FROM ndv_bootstrap'), '999')
  console.log('Restart persistence and incompatible volume checks passed')
} catch (error) {
  if (started) {
    console.error(compose('ps', '-a'))
    console.error(compose('logs', '--tail', '50', 'api', 'web', 'migrate', 'db'))
  }
  throw error
} finally {
  if (started) compose('down', '--volumes', '--remove-orphans')
  rmSync(directory, { recursive: true, force: true, maxRetries: 4 })
}
