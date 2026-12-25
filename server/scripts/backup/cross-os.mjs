// CI only. No path or backup selection input. Transfer a single generated
// five-work, zero-account fixture in memory between ephemeral runners.
import assert from 'node:assert/strict'
import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gzipSync, gunzipSync } from 'node:zlib'
import { lab, source } from './lab.mjs'
import { portableFixture, ids } from './portable-fixture.mjs'
import { adminPool, capture, tables } from './snapshot.mjs'
import { recover } from './restore.mjs'
import { format, write } from './vault.mjs'
import { readSnapshot } from '../catalog/snapshot.mts'

function inventory(m) {
  assert.equal(m.version, 2)
  assert.equal(m.tables.users.rows, 0)
  assert.equal(m.tables.login_identities.rows, 0)
  assert.equal(m.tables.library_receipts.rows, 0)
  assert.equal(m.tables.works.rows, 5)
  assert.equal(m.objects.length, 1)
  assert.equal(m.environment.icuLocale, 'en-US')
  const k = m.objects[0].sha256
  return [
    'manifest.json',
    'COMPLETE',
    ...tables(false).map((t) => t + '.copy'),
    'media/.ndv-media',
    'media/objects/' + k.slice(0, 2) + '/' + k.slice(2, 4) + '/' + k + '.webp',
  ]
}
assert.equal(process.env.GITHUB_ACTIONS, 'true')
await lab(async ({ config, root, target }) => {
  if (process.platform === 'win32') {
    const admin = adminPool({ ...config, database: { ...config.database, database: 'postgres' } })
    try {
      await admin.query('create database ndv_test template template0')
    } finally {
      await admin.end()
    }
    await portableFixture('en-US', async (ctx) => {
      assert.ok((await ctx.sync({ apply: true })).ready)
      const { m } = await capture(source(ctx), root)
      const files = []
      for (const file of inventory(m))
        files.push((await readFile(join(root, m.id, file))).toString('base64'))
      const payload = gzipSync(JSON.stringify(files)).toString('base64')
      assert.ok(payload.length < 64000)
      await appendFile(process.env.GITHUB_OUTPUT, 'sample=' + payload + '\n')
    })
  } else {
    assert.equal(process.platform, 'linux')
    const files = JSON.parse(
      gunzipSync(Buffer.from(process.env.NDV_SAMPLE, 'base64'), { maxOutputLength: 1024 ** 2 }),
    )
    const m = format.parse(JSON.parse(Buffer.from(files[0], 'base64')))
    for (const [i, name] of inventory(m).entries()) {
      const file = join(root, m.id, name)
      await mkdir(join(file, '..'), { recursive: true, mode: 0o700 })
      await write(file, Buffer.from(files[i], 'base64'))
    }
    const result = await recover(config, root, m.id, {
      ...target(async (ctx) => {
        const c = await ctx.pool.connect()
        try {
          assert.deepEqual(
            (await readSnapshot(c)).releases.map((r) => r.id),
            ids,
          )
        } finally {
          c.release()
        }
      }),
      locale: 'C',
    })
    assert.equal(result.compatibility, 'locale_difference_validated')
    console.log('Windows ICU to Linux C verified', result.objects)
  }
})
