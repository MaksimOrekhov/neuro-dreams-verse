import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { fixture } from '../test/media-fixture.mjs'
import { identity } from '../test/identity-http.mjs'

async function sample(count, operation) {
  const times = []
  for (let i = 0; i < count; i++) {
    const start = performance.now()
    await operation(i)
    times.push(performance.now() - start)
  }
  times.sort((a, b) => a - b)
  const at = (q) => Number(times[Math.ceil(q * count) - 1].toFixed(2))
  return { count, medianMs: at(0.5), p95Ms: at(0.95) }
}
async function memory(operation) {
  const base = process.memoryUsage.rss()
  let peak = base
  const timer = setInterval(() => {
    peak = Math.max(peak, process.memoryUsage.rss())
  }, 1)
  try {
    await operation()
    return Number(((peak - base) / 1048576).toFixed(2))
  } finally {
    clearInterval(timer)
  }
}
await fixture(async ({ runtime, media, sync, query }) => {
  assert.ok((await sync({ apply: true })).ready)
  await identity({ ...runtime, media }, async ({ app, expect, call }) => {
    const passwords = app.get(Symbol.for('ndv.passwords'))
    const input = { username: 'viewer0', password: randomBytes(20).toString('hex') }
    const encode = () => passwords.encode(input.password)
    const oneRSSMiB = await memory(encode)
    const twoRSSMiB = await memory(() => Promise.all([encode(), encode()]))
    const register = await sample(5, (i) =>
      expect(202, 'auth/register', { ...input, username: 'viewer' + i }),
    )
    const {
      rows: [account],
    } = await query("select password_hash from login_identities where subject='viewer0'")
    const verify = await sample(20, async () =>
      assert.ok(await passwords.check(input.password, account.password_hash)),
    )
    const { cookie } = await expect(200, 'auth/login', input)
    const me = await sample(50, () => expect(200, 'me', undefined, cookie))
    const catalog = async () => assert.equal((await call('catalog')).status, 200)
    await catalog()
    const idle = await sample(20, catalog)
    const start = performance.now()
    const burst = Promise.all(Array.from({ length: 8 }, () => call('auth/login', input))).then(
      (results) => ({
        elapsedMs: Math.round(performance.now() - start),
        statuses: results.map((r) => r.status),
      }),
    )
    const concurrent = await sample(10, catalog)
    console.log({
      register,
      verify,
      me,
      oneRSSMiB,
      twoRSSMiB,
      idle,
      concurrent,
      burst: await burst,
    })
  })
})
