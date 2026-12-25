import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { op, path, post } from '../../test/library-http.mjs'
import { origin } from '../account-stack.mjs'

export async function profiles(browser, state, phase) {
  const alice = await browser.newContext(),
    peer = await browser.newContext(),
    bob = await browser.newContext()
  const contexts = [alice, peer, bob]
  async function call(ctx, endpoint, data, status = 200) {
    const res = await ctx.request.fetch(origin + '/api/v1/' + endpoint, {
      method: data ? 'POST' : 'GET',
      headers: { origin, 'x-ndv-request': '1' },
      data,
    })
    assert.equal(res.status(), status, endpoint + ' returned ' + res.status())
    if (status === 200) return res.json()
  }
  if (phase === 'source') {
    state.users = ['dawn', 'dusk'].map((username) => ({ username, password: randomUUID() }))
    for (const user of state.users) await call(alice, 'auth/register', user, 202)
  }
  for (const [i, ctx] of contexts.entries()) {
    if (phase !== 'source') {
      await ctx.addCookies(state.cookies[i])
      await call(ctx, 'me', undefined, phase === 'recover' ? 401 : 200)
    }
    if (phase !== 'resume') await call(ctx, 'auth/login', state.users[i === 2 ? 1 : 0])
  }
  if (phase === 'source') {
    const ids = [state.work.id]
    const mutation = op('0', { type: 'save', ids })
    const ack = await call(alice, post, mutation)
    assert.deepEqual(await call(peer, post, mutation), ack)
    for (const command of [
      { type: 'bookmark', releaseId: state.release.id },
      { type: 'createFolder', name: 'Garden', ids },
    ]) {
      await call(peer, post, op((await call(peer, path)).revision, command))
    }
    await call(bob, post, op('0', { type: 'save', ids: [state.catalog.works[0].id] }))
    state.libraries = await Promise.all([call(alice, path), call(bob, path)])
    assert.notDeepEqual(state.libraries[0].saved, state.libraries[1].saved)
    state.cookies = await Promise.all(contexts.map((ctx) => ctx.cookies()))
    for (const cookies of state.cookies) assert.ok(cookies.length)
  }
  return async () => {
    for (const [i, ctx] of contexts.entries())
      assert.deepEqual(await call(ctx, path), state.libraries[i === 2 ? 1 : 0])
  }
}
