import { baseline, baselineRoot } from '../../test/catalog-v1.mjs'
import assert from 'node:assert/strict'
import { stack, origin } from '../account-stack.mjs'
import { client, produce, enable, stage } from './producer.mjs'
import test from 'node:test'
import { randomUUID, createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { identity } from '../../test/identity-http.mjs'
import { account } from '../../test/library-http.mjs'
import { sandbox } from './service.mjs'
import { mediaUrl } from '../../src/media/url.ts'
import { reviewId } from './candidate.mjs'
const configure = async (context) => ({ ...(await enable(context)), context })
const scenario = (label, fn) => test(label, () => stack(fn, configure, baseline, baselineRoot))
scenario(
  'two prepares, interrupted stage, restart, duplicate approval and commit, historical receipt',
  async ({ query, key, stop, start, context }) => {
    const send = client(key)
    const draft = await produce(query, 'four')
    const { input, objects } = draft,
      id = input.operationId
    await client('viewer')('prepare', input, 403)
    await send('prepare', { ...input, seed: 42 }, 400)
    const [a, b] = await Promise.all([send('prepare', input), send('prepare', input)])
    assert.deepEqual(a, b)
    console.log(a.state)
    const path = id + '/stage/' + input.assets[0].sha256
    const bytes = objects.get(input.assets[0].url)
    await send(path, bytes.subarray(1), 400)
    await send(path, Buffer.alloc(bytes.length), 400)
    await send(id + '/inspect', undefined, 409)
    const hidden = origin + mediaUrl(10002, 'thumb', 1, input.assets[0].sha256)
    assert.equal((await fetch(hidden)).status, 404)
    await send(path, bytes)
    await send(path, bytes)
    await stop()
    await start()
    await stage(send, draft)
    const review = await send(id + '/inspect')
    assert.equal(review.frames.length, 4)
    assert.equal((await fetch(hidden)).status, 404)
    await client(review.reviewId)(id, undefined, 403)
    await send(
      id + '/approve',
      { confirm: 'APPROVE-TEST-' + reviewId({ ...input, base: '2' }) },
      409,
    )
    const changed = structuredClone(input)
    changed.entry.release.title = 'Changed'
    assert.deepEqual((await send('prepare', changed, 409)).summary.conflicts, ['OPERATION_REUSED'])
    await assert.rejects(context.sync({ apply: true }), /sandbox_managed/)
    const confirm = { confirm: 'APPROVE-TEST-' + review.reviewId }
    await Promise.all([send(id + '/approve', confirm), send(id + '/approve', confirm)])
    // Inject a failure after writing the new edition, before recording the receipt.
    await query(
      "create function fail_projection() returns trigger language plpgsql as $$ begin raise exception 'test';end $$;create trigger fail_projection before insert on catalog_publication for each row execute function fail_projection()",
    )
    await send(id + '/commit', confirm, 503)
    assert.equal((await query('select count(*) from works where id=10002')).rows[0].count, '0')
    assert.equal((await send(id)).state, 'Approved')
    await query('drop trigger fail_projection on catalog_publication')
    const publish = () => send(id + '/commit', confirm)
    const pair = await Promise.all([publish(), publish()])
    assert.deepEqual(pair[0], pair[1])
    console.log('published', pair[0].revision)
    const data = await (await fetch(origin + '/api/v1/catalog')).json()
    assert.ok(data.catalog.works.some((w) => w.id === 10002))
    await send(id + '/rollback', { confirm: 'WITHDRAW-TEST-' + review.reviewId })
    assert.deepEqual(await publish(), pair[0])
    console.log('rollback passed')
    assert.equal((await fetch(hidden)).status, 404)
  },
)
async function ready(send, draft) {
  const id = draft.input.operationId
  await send('prepare', draft.input)
  await stage(send, draft)
  const { reviewId } = await send(id + '/inspect')
  const confirmation = { confirm: 'APPROVE-TEST-' + reviewId }
  await send(id + '/approve', confirmation)
  return {
    id,
    commit: (status) => send(id + '/commit', confirmation, status),
    withdraw: () => send(id + '/rollback', { confirm: 'WITHDRAW-TEST-' + reviewId }),
  }
}
scenario(
  'competing assignments and selective withdrawal preserve another release, Audit and viewer data',
  async ({ key, query, context, sweep }) => {
    const send = client(key)
    const first = await ready(send, await produce(query, 'one'))
    const competing = await ready(send, await produce(query, 'four', 1))
    await first.commit()
    await competing.commit(409)
    assert.equal((await send(competing.id)).state, 'Stale')
    const second = await produce(query, 'four', 2)
    const { input, objects } = second
    const file = await context.file(10001, 'thumb')
    const bytes = await readFile(file.path)
    const thumb = input.entry.works[0].variants.thumb
    Object.assign(thumb, { width: 254, height: 384, bytes: bytes.length })
    Object.assign(input.assets[0], {
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    })
    objects.set(thumb.url, bytes)
    const b = await ready(send, second)
    await b.commit()
    await identity({ ...context.runtime, media: context.media }, async (http) => {
      const viewer = await account(http, 'viewer')
      await viewer.apply({ type: 'save', ids: [0, 10001, 10002, 10003] })
      await viewer.apply({ type: 'bookmark', releaseId: 'winter-watch' })
      await viewer.apply({
        type: 'createFolder',
        folderId: randomUUID(),
        name: 'Birds',
        ids: [10002, 10003],
      })
      const before = await viewer.read()
      await first.withdraw()
      assert.deepEqual(await viewer.read(), before)
    })
    const catalog = (await (await fetch(origin + '/api/v1/catalog')).json()).catalog
    assert.ok(!catalog.works.some((w) => w.id === 10002))
    assert.ok(catalog.works.some((w) => w.id === 0))
    assert.ok(catalog.releases.some((r) => r.id === 'winter-watch' && r.number === 5))
    assert.ok(catalog.releases.some((r) => r.id === input.entry.release.id))
    assert.equal(
      (
        await query(
          "select count(*) from catalog_identities where kind='works' and public_id='10002'",
        )
      ).rows[0].count,
      '1',
    )
    const audit = await sweep({ grace: 0 })
    await sweep({ grace: 0, confirm: audit.token })
    for (const work of [10001, 10003])
      assert.equal(
        (await fetch(origin + catalog.works.find((w) => w.id === work).variants.thumb.url)).status,
        200,
      )
    const again = await ready(send, await produce(query, 'one', 3))
    await again.commit()
    assert.equal((await send(again.id)).state, 'Published')
  },
)
scenario(
  'cancel during upload, binding, orphan grace, interrupted deletion and retry',
  async ({ key, query, context, sweep }) => {
    const send = client(key)
    const draft = await produce(query, 'one')
    const { input, objects } = draft,
      id = input.operationId
    await assert.rejects(sandbox(context))
    await assert.rejects(
      sandbox(
        { ...context, runtime: { ...context.runtime, database: { database: 'ndv' } } },
        'synthetic-only',
      ),
    )
    await send('prepare', input)
    const { store } = context
    const original = store.stage.bind(store)
    const entered = Promise.withResolvers(),
      resume = Promise.withResolvers()
    const upload = (i, status) =>
      send(id + '/stage/' + input.assets[i].sha256, objects.get(input.assets[i].url), status)
    for (const code of ['ENOSPC', 'EACCES']) {
      store.stage = async () => {
        throw Object.assign(Error(), { code })
      }
      await upload(0, 503)
      assert.deepEqual((await send(id)).staged, [])
    }
    store.stage = original
    await upload(0)
    assert.equal((await sweep({ grace: 0 })).reasons.active, 1)
    store.stage = async (...args) => {
      entered.resolve()
      await resume.promise
      return original(...args)
    }
    const pending = upload(1, 409)
    await entered.promise
    await send(id + '/cancel', {})
    resume.resolve()
    await pending
    assert.equal((await send(id)).state, 'Cancelled')
    assert.equal((await sweep()).candidates, 0)
    const dry = await sweep({ grace: 0 })
    assert.equal(dry.candidates, 2)
    const remove = store.remove.bind(store)
    store.remove = async () => {
      throw Error('EACCES')
    }
    await assert.rejects(sweep({ grace: 0, confirm: dry.token }))
    store.remove = remove
    assert.equal((await sweep({ grace: 0, confirm: dry.token })).removed, 2)
    assert.equal((await sweep({ grace: 0 })).candidates, 0)
    const identity = store.identity.bind(store)
    store.identity = async () => randomUUID()
    await send(id, undefined, 503)
    await assert.rejects(sweep({ grace: 0 }))
    store.identity = identity
  },
)
scenario(
  'cancel during verification, concurrent sweep and stale expiry',
  async ({ key, query, context, sweep }) => {
    const send = client(key)
    const job = await ready(send, await produce(query, 'one'))
    const entered = Promise.withResolvers(),
      release = Promise.withResolvers()
    const check = context.store.verify.bind(context.store)
    context.store.verify = async (file) => {
      entered.resolve()
      await release.promise
      return check(file)
    }
    const committing = job.commit(409)
    await entered.promise
    await send(job.id + '/cancel', {})
    const cleaning = sweep({ grace: 0 })
    await assert.rejects(context.sync({ apply: true }), /sandbox_managed/)
    release.resolve()
    await committing
    assert.ok((await cleaning).candidates)
    assert.equal((await send(job.id)).state, 'Cancelled')
    const expired = await ready(send, await produce(query, 'four'))
    await query("update rehearsal set expires=now()-interval '1 minute' where id=$1", [expired.id])
    await expired.commit(409)
    assert.equal((await send(expired.id)).state, 'Expired')
  },
)
scenario(
  'disconnect during SQL, lost HTTP acknowledgement, restart and authenticated replay',
  async ({ key, query, context, stop, start }) => {
    const send = client(key)
    const job = await ready(send, await produce(query, 'one'))
    const connect = context.pool.connect.bind(context.pool)
    context.pool.connect = async () => {
      const db = await connect()
      context.pool.connect = connect
      const original = db.query.bind(db)
      db.query = async (...args) => {
        if (String(args[0]).startsWith('insert into catalog_publication')) {
          await db.end()
          throw Error('Disconnected')
        }
        return original(...args)
      }
      return db
    }
    await job.commit(503)
    assert.equal((await send(job.id)).state, 'Approved')
    const review = await send(job.id + '/inspect')
    const reply = await fetch(
      process.env.NDV_DEV_API + '/api/v1/author/publications/' + job.id + '/commit',
      {
        method: 'POST',
        headers: { origin, authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: 'APPROVE-TEST-' + review.reviewId }),
      },
    )
    await reply.body.cancel()
    await stop()
    await start()
    const status = await send(job.id)
    assert.equal(status.state, 'Published')
    await client('invalid')(job.id + '/commit', {}, 403)
    assert.deepEqual(await job.commit(), status.result)
    assert.equal(
      (await query("select count(*) from releases where slug='garden-birds'")).rows[0].count,
      '1',
    )
  },
)
scenario(
  'viewer cookies, invalid WebP content, changed approvals, reserved IDs and repeated verification',
  async ({ query, key, context, stop, start }) => {
    const send = client(key)
    const draft = await produce(query, 'four')
    const { input, objects } = draft,
      id = input.operationId
    const headers = { origin, 'content-type': 'application/json', 'x-ndv-request': '1' }
    const url = origin + '/api/v1/'
    const credentials = JSON.stringify({ username: 'syntheticviewer', password: randomUUID() })
    let response
    for (const action of ['register', 'login'])
      response = await fetch(url + 'auth/' + action, { method: 'POST', headers, body: credentials })
    assert.equal(response.status, 200)
    const viewer = await fetch(url + 'author/publications/prepare', {
      method: 'POST',
      headers: { ...headers, cookie: response.headers.get('set-cookie').split(';')[0] },
      body: JSON.stringify(input),
    })
    assert.equal(viewer.status, 403)
    const prior = structuredClone(input)
    prior.entry.works[0].id = 0
    prior.entry.release.cover = prior.entry.release.members[0] = 0
    await send('prepare', prior, 409)
    const bad = structuredClone(input)
    bad.operationId = randomUUID()
    const invalid = Buffer.alloc(input.assets[0].bytes)
    bad.assets[0].sha256 = createHash('sha256').update(invalid).digest('hex')
    await send('prepare', bad)
    await send(bad.operationId + '/stage/' + bad.assets[0].sha256, invalid, 400)
    await send('prepare', input)
    await stage(send, draft)
    const review = await send(id + '/inspect')
    for (const mutate of [
      (c) => (c.entry.release.cover = c.entry.works[1].id),
      (c) => c.entry.works.reverse(),
      (c) => (c.entry.release.description = 'Different'),
      (c) => (c.entry.works[0].portrait = '5% 10%'),
      (c) => (c.assets[0].sha256 = 'c'.repeat(64)),
      (c) => (c.sourceDigest = 'f'.repeat(64)),
    ]) {
      const change = structuredClone(input)
      mutate(change)
      await send(id + '/approve', { confirm: 'APPROVE-TEST-' + reviewId(change) }, 409)
    }
    const confirm = { confirm: 'APPROVE-TEST-' + review.reviewId }
    await send(id + '/approve', confirm)
    const verify = context.store.verify.bind(context.store)
    context.store.verify = async (file) => {
      if (file.sha256 === input.assets[0].sha256) throw Error('corrupt')
      return verify(file)
    }
    await send(id + '/commit', confirm, 503)
    context.store.verify = verify
    await stop()
    await start()
    assert.equal((await send(id)).state, 'Approved')
    assert.ok(objects.size)
    await send(id + '/commit', confirm)
  },
)
