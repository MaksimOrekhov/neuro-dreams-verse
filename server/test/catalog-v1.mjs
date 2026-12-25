import { after } from 'node:test'
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { publicRoot } from '../scripts/catalog/source.mts'

// V1 migration and publication scenarios reserve the IDs after Winter Watch.
// Give them exactly their 27 files, without relaxing the public tree validator.
export const baseline = JSON.parse(
  await readFile(new URL('./manifest-v1.json', import.meta.url), 'utf8'),
)
export const baselineRoot = await mkdtemp(resolve('node_modules/catalog-v1-'))
after(() => rm(baselineRoot, { recursive: true, force: true, maxRetries: 3 }))
for (const work of baseline.works) {
  for (const { url } of Object.values(work.variants)) {
    const target = join(baselineRoot, url)
    await mkdir(dirname(target), { recursive: true })
    await copyFile(join(publicRoot, url), target)
  }
}
