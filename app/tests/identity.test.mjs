import test from 'node:test'
import assert from 'node:assert/strict'
import { identity } from '../src/identity.ts'
const viewer = { username: 'alice' }
test('only an authoritative 401 signs out and manual retries recover the same viewer', async () => {
  const responses = [
    Response.json(viewer),
    new Response(null, { status: 503 }),
    null,
    Response.json(viewer),
    new Response(null, { status: 401 }),
  ]
  let state
  const client = identity(
    (value) => {
      state = value
    },
    async (url, options) => {
      assert.equal(url, '/api/v1/me')
      assert.equal(options.cache, 'no-store')
      const response = responses.shift()
      if (!response) throw Error()
      return response
    },
  )
  for (const status of [
    'Signed in',
    'Service unavailable',
    'Network error',
    'Signed in',
    'Signed out',
  ]) {
    await client.refresh()
    assert.deepEqual(state, { status, viewer: status === 'Signed out' ? undefined : viewer })
  }
})
test('a late successful body cannot restore an invalidated or switched account', async () => {
  const gate = Promise.withResolvers(),
    started = Promise.withResolvers()
  let first = true
  let state
  const client = identity(
    (v) => {
      state = v
    },
    async () => {
      if (!first) return Response.json({ username: 'bob' })
      first = false
      return {
        status: 200,
        json() {
          started.resolve()
          return gate.promise
        },
      }
    },
  )
  const stale = client.refresh()
  await started.promise
  client.invalidate()
  await client.refresh()
  gate.resolve(viewer)
  await stale
  assert.deepEqual(state, { status: 'Signed in', viewer: { username: 'bob' } })
})
