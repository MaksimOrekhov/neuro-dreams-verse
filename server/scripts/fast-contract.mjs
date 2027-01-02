import { existsSync } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { verifyDesktop } from '../src/catalog/desktop.ts'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { planGallery } from '../../scripts/production-catalog.mjs'
import { approved } from './migration/source.mjs'

// Check the server's import (including retired identities and media hashes)
// against the production Pages projection without opening a database.
const index = new URL('../../app/src/content/published.json', import.meta.url)
const gallery = planGallery(JSON.parse(await readFile(index, 'utf8')))
const source = await approved()
source.check()
assert.deepEqual(source.data.works, gallery.works)
assert.deepEqual(source.data.releases, gallery.releases)
assert.equal(source.summary.variants, gallery.works.length * 3)
const { works, collections, variants, reserved, digest } = source.summary
console.log(JSON.stringify({ works, collections, variants, reserved, digest }))

// Exercise the actual API validator against the on-disk public media inventory.
const desktop = new URL('../../app/desktop/', import.meta.url)
if (existsSync(new URL('catalog.json', desktop))) {
  const snapshot = JSON.parse(await readFile(new URL('catalog.json', desktop), 'utf8'))
  const assets = {}
  const media = new URL('media/', desktop)
  if (existsSync(media)) {
    for (const name of await readdir(media)) {
      assert.match(name, /^[a-f0-9]{64}\.png$/)
      assets['media/' + name] = (await stat(new URL(name, media))).size
    }
  }
  assert.deepEqual(verifyDesktop({ revision: snapshot.revision, snapshot, assets }), snapshot)
  console.log('Verified Desktop API projection', snapshot.revision, Object.keys(assets).length)
}
