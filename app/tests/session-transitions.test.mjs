import test from 'node:test'
import assert from 'node:assert/strict'
import { identity, activeViewer } from '../src/identity.ts'

const alice = { username: 'alice' },
  bob = { username: 'bob' }
const login = { action: 'login', body: { ...bob, password: 'disposable example' } }
const signed = (viewer) => ({ status: 'Signed in', viewer })
const unavailable = { status: 'Service unavailable', viewer: alice }

async function tabs(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis.navigator, 'locks')
  let lock = Promise.resolve()
  Object.defineProperty(globalThis.navigator, 'locks', {
    configurable: true,
    value: {
      request(key, work) {
        assert.equal(key, 'ndv-session')
        lock = lock.then(work)
        return lock
      },
    },
  })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis.navigator, 'locks', previous)
    else delete globalThis.navigator.locks
  })
  const states = [],
    reads = [0, 0],
    posts = [],
    messages = [],
    pending = []
  const responses = [[alice], [alice]]
  const clients = [0, 1].map((i) =>
    identity(
      (state) => {
        states[i] = state
      },
      async (url, options) => {
        if (options.method === 'POST') posts.push(url)
        else reads[i]++
        const result = await responses[i].shift()
        if (result === 'offline') throw Error('offline')
        return typeof result === 'number'
          ? new Response(null, { status: result })
          : Response.json(result)
      },
    ),
  )
  await Promise.all(clients.map((client) => client.refresh()))
  reads.fill(0)
  const change = async (input) => {
    const result = await clients[0].change(input, (signal) => {
      messages.push(signal)
      clients[1].invalidate(signal)
      pending.push(clients[1].refresh())
    })
    await Promise.all(pending)
    return result
  }
  function check(expected, counts, signals, mutations) {
    assert.deepEqual(states, expected)
    assert.deepEqual(
      states.map(activeViewer),
      expected.map((s) => (s.status === 'Signed in' ? s.viewer : undefined)),
    )
    assert.deepEqual(messages, signals)
    assert.deepEqual(reads, counts)
    assert.deepEqual(
      posts,
      mutations.map((a) => '/api/v1/auth/' + a),
    )
  }
  return { responses, clients, change, check }
}
test('Alice remains last seen after rejected Bob login and a failed session check', async (t) => {
  const { responses, change, check } = await tabs(t)
  responses[0].push(401, 503)
  responses[1].push(503)
  assert.equal(await change(login), 'Invalid credentials')
  check([unavailable, signed(alice)], [1, 0], [], ['login'])
})
const offline = { status: 'Network error', viewer: alice }
const out = { status: 'Signed out', viewer: undefined }
const logout = { action: 'logout' },
  all = { action: 'logoutAll' }
const cases = [
  // input, post result, next /me, local and peer session, broadcast, feedback
  [login, 401, 'offline', offline, signed(alice), null, 'Invalid credentials'],
  [login, 429, alice, signed(alice), signed(alice), null, 'Rate limited'],
  [login, 400, 503, unavailable, signed(alice), null, 'Check username and password'],
  [login, 503, 503, unavailable, unavailable, 'recheck', 'Service unavailable'],
  [
    login,
    200,
    503,
    { ...unavailable, viewer: undefined },
    { ...unavailable, viewer: undefined },
    'changed',
    '',
  ],
  [
    logout,
    204,
    503,
    { ...unavailable, viewer: undefined },
    { ...unavailable, viewer: undefined },
    'changed',
    '',
  ],
  [
    all,
    204,
    'offline',
    { ...offline, viewer: undefined },
    { ...offline, viewer: undefined },
    'changed',
    '',
  ],
  [logout, 503, 'offline', offline, offline, 'recheck', 'Service unavailable'],
  [logout, 429, alice, signed(alice), signed(alice), null, 'Rate limited'],
  [login, 'offline', bob, signed(bob), signed(bob), 'recheck', 'Network error'],
  [logout, 'offline', 401, out, out, 'recheck', 'Network error'],
  [login, 200, bob, signed(bob), signed(bob), 'changed', ''],
  [all, 401, 401, out, signed(alice), null, 'Session expired'],
]
for (const [input, post, read, local, peer, signal, message] of cases) {
  test(input.action + ' ' + post + ' followed by /me ' + (read.username ?? read), async (t) => {
    const { responses, change, check, clients } = await tabs(t)
    const revoke = input !== login
    const path = input === all ? 'logout-all' : input.action
    if (revoke) responses[0].push(alice)
    responses[0].push(post, read)
    responses[1].push(read)
    assert.equal(await change(input), message)
    const counts = [revoke ? 2 : 1, signal ? 1 : 0]
    const signals = signal ? [signal] : []
    check([local, peer], counts, signals, [path])
    if (local === offline || local === unavailable) {
      // Last seen cannot authorize even a programmatic revocation.
      await change(all)
      check([local, peer], counts, signals, [path])
    }
    if (post === 503 && revoke) {
      for (const result of [503, 'offline', alice]) {
        const next = result === 503 ? unavailable : result === 'offline' ? offline : signed(alice)
        responses.forEach((queue) => queue.push(result))
        await Promise.all(clients.map((c) => c.refresh()))
        counts[0]++
        counts[1]++
        check([next, next], counts, signals, [path])
      }
    }
  })
}
for (const status of [202, 400, 'offline']) {
  test('registration ' + status + ' never changes either session', async (t) => {
    const { responses, change, check } = await tabs(t)
    responses[0].push(status)
    await change({ ...login, action: 'register' })
    check([signed(alice), signed(alice)], [0, 0], [], ['register'])
  })
}
for (const input of [login, logout]) {
  test('both tabs ignore delayed Alice after ' + input.action, async (t) => {
    const { responses, change, check, clients } = await tabs(t)
    const stale = Promise.withResolvers()
    responses.forEach((queue) => queue.push(stale.promise))
    const pending = clients.map((client) => client.refresh())
    const next = input === login ? bob : 401
    const expected = input === login ? signed(bob) : out
    if (input === logout) responses[0].push(alice)
    responses[0].push(input === login ? 200 : 204, next)
    responses[1].push(next)
    await change(input)
    stale.resolve(alice)
    await Promise.all(pending)
    check([expected, expected], [input === login ? 2 : 3, 2], ['changed'], [input.action])
  })
}
test('superseded logout preflight cannot revoke a different session', async (t) => {
  const { responses, change, check, clients } = await tabs(t)
  const stale = Promise.withResolvers()
  const newer = Promise.withResolvers()
  responses[0].push(stale.promise, newer.promise)
  const pending = change(all)
  await Promise.resolve()
  const latest = clients[0].refresh()
  stale.resolve(alice)
  await pending
  check([signed(alice), signed(alice)], [2, 0], [], [])
  newer.resolve(bob)
  await latest
  check([signed(bob), signed(alice)], [2, 0], [], [])
})
test('queued logout for Alice cannot act on Bob after login', async (t) => {
  const { responses, change, check } = await tabs(t)
  responses[0].push(200, bob, bob)
  responses[1].push(bob)
  await Promise.all([change(login), change(logout)])
  check([signed(bob), signed(bob)], [2, 1], ['changed'], ['login'])
})
for (const [result, signal, viewer] of [
  [200, 'changed', undefined],
  ['offline', 'recheck', alice],
]) {
  test('no tab can use private controls while reconciling ' + signal, async (t) => {
    const { responses, change, check } = await tabs(t)
    const read = Promise.withResolvers()
    responses[0].push(result, read.promise)
    responses[1].push(read.promise)
    const pending = change(login)
    await new Promise((resolve) => setImmediate(resolve))
    const checking = { status: 'Checking', viewer }
    check([checking, checking], [1, 1], [signal], ['login'])
    read.resolve(bob)
    await pending
    check([signed(bob), signed(bob)], [1, 1], [signal], ['login'])
  })
}
