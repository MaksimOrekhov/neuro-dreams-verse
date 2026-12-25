import { randomBytes, randomUUID } from 'node:crypto'
import { identity } from './identity-http.mjs'
import { fixture } from './media-fixture.mjs'
import assert from 'node:assert/strict'
export const path = 'me/library',
  post = path + '/operations'
export const op = (expectedRevision, command, operationId = randomUUID()) => ({
  expectedRevision,
  command,
  operationId,
})
export async function account(
  { expect },
  username,
  previous,
  password = randomBytes(20).toString('hex'),
) {
  const credentials = { username, password }
  await expect(202, 'auth/register', credentials)
  const login = async (cookie) => (await expect(200, 'auth/login', credentials, cookie)).cookie
  const cookie = await login(previous)
  const read = async (key = cookie) => JSON.parse((await expect(200, path, undefined, key)).data)
  const execute = async (body, status = 200, key = cookie) =>
    JSON.parse((await expect(status, post, body, key)).data)
  const apply = async (command, key = cookie) =>
    execute(op((await read(key)).revision, command), 200, key)
  const conflict = async (reason, command) => {
    const { revision } = await read()
    const result = await execute(op(revision, command), 409)
    assert.equal(result.reason, reason)
    assert.equal(result.currentRevision, revision)
  }
  const undo = (target) => apply({ type: 'undo', target: target.operationId })
  return { cookie, login, read, execute, apply, conflict, undo }
}
export const setup = (run) =>
  fixture((ctx) =>
    identity({ ...ctx.runtime, media: ctx.media }, async (http) =>
      run({ ...ctx, ...http, ...(await account(http, 'alice')) }),
    ),
  )
