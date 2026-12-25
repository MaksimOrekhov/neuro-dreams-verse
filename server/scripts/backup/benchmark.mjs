import { mkdtemp, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { createRequire } from 'node:module'
import { fixture } from '../../test/media-fixture.mjs'
import { live } from '../../../app/src/content/live.ts'
import template from '../../test/manifest-v1.json' with { type: 'json' }
import { synthetic } from '../../test/synthetic.mjs'
import { createApplication } from '../../src/application.ts'
import { capture, tables } from './snapshot.mjs'
import { size, verify, requireSafe } from './vault.mjs'
import { recover } from './restore.mjs'
import { lab, source } from './lab.mjs'

const now = () => performance.now()
const mib = 1024 ** 2
const percentile = (v, p) => [...v].sort((a, b) => a - b)[Math.ceil(p * v.length) - 1]
async function textured(data, root) {
  const sharp = createRequire(new URL('../../../app/package.json', import.meta.url))('sharp')
  const width = 1440,
    height = 2176
  for (const w of data.works) {
    const raw = Buffer.alloc(width * height * 3)
    let seed = w.id + 1
    for (let i = 0; i < raw.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      raw[i] = ((i % width) / 4 + (seed >>> 26)) % 256
    }
    const file = 'unique-' + w.id + '.webp'
    const { size } = await sharp(raw, { raw: { width, height, channels: 3 } })
      .webp({ quality: 82 })
      .toFile(join(root, file))
    w.variants.download = { ...w.variants.download, width, height, bytes: size, url: './' + file }
  }
}
async function request(url, tag) {
  const start = now()
  const res = await fetch(url + '/api/v1/catalog', { headers: tag ? { 'If-None-Match': tag } : {} })
  await res.arrayBuffer()
  requireSafe(res.status === (tag ? 304 : 200), 'api')
  return { ms: now() - start, tag: res.headers.get('etag') }
}
for (const [scenario, scale] of [
  ['internal'],
  ['shared', 100],
  ['shared', 1000],
  ['shared', 10000],
  ['textured', 24],
]) {
  const dir = scenario === 'internal' ? undefined : await mkdtemp(resolve('node_modules/synth-'))
  try {
    const data = dir ? await synthetic(scale, dir, template) : live
    if (scenario === 'textured') await textured(data, dir)
    const n = data.works.length
    await lab(async ({ root, config, target }) =>
      fixture(
        async (ctx) => {
          requireSafe((await ctx.sync({ apply: true })).ready, 'sync')
          const url = await ctx.start()
          const { tag } = await request(url)
          for (let trial = 1; trial <= 3; trial++) {
            const idle = [],
              busy = []
            for (let i = 0; i < 20; i++) idle.push((await request(url, tag)).ms)
            const rss = process.memoryUsage().rss / mib
            const cpu = process.cpuUsage()
            const start = now()
            let done = false
            async function background() {
              while (!done) busy.push((await request(url, tag)).ms)
            }
            const [out] = await Promise.all([
              capture(source(ctx), root).finally(() => {
                done = true
              }),
              background(),
            ])
            const created = now()
            requireSafe(
              out.m.tables.works.rows === n && out.m.tables.releases.rows === data.releases.length,
              'benchmark_catalog',
            )
            const loss = Date.now() - Date.parse(out.m.created)
            await verify(root, out.m.id, tables)
            const checked = now()
            let restored, validation
            await recover(
              config,
              root,
              out.m.id,
              target(async ({ runtime, result }) => {
                validation = result.verificationMs
                const app = await createApplication(runtime, () => {})
                try {
                  await app.listen(0, '127.0.0.1')
                  const res = await request(await app.getUrl())
                  requireSafe(res.tag === tag, 'etag')
                  restored = now()
                } finally {
                  await app.close()
                }
              }),
            )
            const usage = process.cpuUsage(cpu)
            const values = [
              n,
              trial,
              (created - start) / 1000,
              (checked - created) / 1000,
              (restored - checked) / 1000,
              validation / 1000,
              size(out.m) / mib,
              out.lockMs,
              rss,
              process.resourceUsage().maxRSS / 1024,
              (usage.user + usage.system) / (now() - start) / 10,
              percentile(idle, 0.5),
              percentile(idle, 0.95),
              percentile(busy, 0.5),
              percentile(busy, 0.95),
              out.m.objects.reduce((sum, o) => sum + o.bytes, 0) / out.copyMs / 1000,
              loss / 1000,
              (restored - created) / 1000,
              busy.length,
              out.m.objects.length,
            ]
            console.log('BENCH ' + scenario + ',' + values.map((v) => +v.toFixed(3)).join(','))
          }
        },
        data,
        dir,
      ),
    )
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true })
  }
}
