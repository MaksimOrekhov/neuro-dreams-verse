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
