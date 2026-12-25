import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { account, setup, op, path, post } from '../library-http.mjs'
test('expected owner guards library, receipts and revocation when a shared cookie switches', () =>
  setup(async (ctx) => {
    const { expect, cookie, login } = ctx
    const owner = (await expect(200, 'me', undefined, cookie)).owner
    assert.match(owner, /^[a-f0-9-]{36}$/)
    assert.equal((await expect(200, 'me', undefined, await login())).owner, owner)
    const bob = await account(ctx, 'other')
    const headers = { 'X-NDV-Owner': owner }
    const body = op('0', { type: 'save', ids: [0] })
    await expect(401, path, undefined, bob.cookie, headers)
    await expect(401, post, body, bob.cookie, headers)
    await expect(401, 'auth/logout-all', {}, bob.cookie, headers)
    assert.deepEqual((await bob.read()).saved, [])
    await expect(200, post, body, cookie, headers)
    assert.deepEqual((await ctx.read()).saved, [0])
  }))
test('only independent saves can rebase across changes including removal tombstones', () =>
  setup(async ({ apply, execute }) => {
    await apply({ type: 'save', ids: [0] })
    await apply({ type: 'unsave', ids: [0] })
    for (const id of [0, 10001]) {
      const conflict = await execute(op('0', { type: 'save', ids: [id] }), 409)
      assert.equal(!!conflict.independent, id === 10001)
    }
    const folderId = randomUUID()
    const create = { type: 'createFolder', folderId, name: 'Moon' }
    assert.equal((await apply(create)).folderId, folderId)
    await apply({ type: 'deleteFolder', folderId })
    assert.equal((await execute(op('4', create), 409)).reason, 'OPERATION_REUSED')
  }))
