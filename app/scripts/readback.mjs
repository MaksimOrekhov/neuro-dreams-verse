import { createHash } from 'node:crypto'
import { isDeepStrictEqual as same } from 'node:util'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
import { receipt } from './receipt.ts'
import entries from '../src/content/published.json' with { type: 'json' }
export async function verifyLive(expected, url, request = fetch, attempts = 6, pause = 5000) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const get = async (path) => {
        const response = await request(new URL(path, url), {
          cache: 'no-store',
          redirect: 'error',
          signal: AbortSignal.timeout(10000),
        })
        if (!response.ok) throw Error('Unreachable')
        return response
      }
      const marker = await (await get('revision.json?rev=' + expected.revision)).json()
      if (marker.revision === expected.revision) {
        if (!same(marker, expected)) return 'mismatch'
        const html = await (await get('./')).text()
        if (!html.includes('id="app"') || !html.includes('content="' + expected.revision + '"'))
          throw Error('Missing app')
        for (const r of expected.releases) {
          for (const path of r.links)
            if (!(await (await get(path)).text()).includes('id="app"')) throw Error('Missing shell')
          const asset = r.assets.find((a) => a.url.endsWith('-download.webp'))
          const bytes = Buffer.from(await (await get(asset.url)).arrayBuffer())
          if (
            bytes.length !== asset.bytes ||
            createHash('sha256').update(bytes).digest('hex') !== asset.sha256
          )
            throw Error('Asset mismatch')
        }
        return 'verified'
      }
      if (attempt === attempts - 1) return 'timeout'
    } catch (error) {
      if (attempt === attempts - 1) return error.name === 'TimeoutError' ? 'timeout' : 'unreachable'
    }
    await new Promise((resolve) => setTimeout(resolve, pause))
  }
  return 'timeout'
}

export async function deployment(expected, url, current, verify = verifyLive) {
  if ((await current()) !== expected.revision) return 'superseded'
  const status = await verify(expected, url)
  return (await current()) === expected.revision ? status : 'superseded'
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const revision = process.env.GITHUB_SHA
  if (!/^[a-f0-9]{40}$/.test(revision)) throw Error('Expected main deployment SHA')
  const current = () =>
    execFileSync(
      'gh',
      ['api', 'repos/' + process.env.GITHUB_REPOSITORY + '/commits/main', '--jq', '.sha'],
      { encoding: 'utf8' },
    ).trim()
  const expected = { revision, releases: entries.map((e) => receipt(e, 'public')) }
  const state = await deployment(expected, process.argv[2], current)
  console.log(JSON.stringify({ state, ...expected }))
  if (state !== 'verified' && state !== 'superseded') process.exitCode = 1
}
