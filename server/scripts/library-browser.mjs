import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

export async function libraryBrowser(page, peer, submit, name) {
  const base = '/api/v1/me/library'
  const call = async (tab, body, status = 200) => {
    const result = await tab.evaluate(
      async ({ base, body }) => {
        const response = await fetch(
          body ? base + '/operations' : base,
          body
            ? {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-NDV-Request': '1' },
                body: JSON.stringify(body),
              }
            : {},
        )
        return {
          status: response.status,
          cache: response.headers.get('cache-control'),
          data: await response.json(),
        }
      },
      { base, body },
    )
    assert.equal(result.status, status)
    assert.match(result.cache, /no-store/)
    return result.data
  }
  let revision = '0'
  const request = (command) => ({ operationId: randomUUID(), expectedRevision: revision, command })
  const apply = async (command) => {
    const result = await call(page, request(command))
    revision = result.revision
    return result
  }
  await call(page, undefined, 401)
  await submit('login', name, 200)
  assert.equal((await call(page)).revision, '0')
  await apply({ type: 'save', ids: [0, 10001] })
  const a = await apply({ type: 'createFolder', name: 'Moon', ids: [0, 10001] })
  const b = await apply({ type: 'createFolder', name: 'Winter' })
  await apply({ type: 'bookmark', releaseId: 'winter-watch' })
  await apply({ type: 'move', from: a.folderId, to: b.folderId, ids: [0, 10001] })
  const lost = request({ type: 'unsave', ids: [0, 10001] })
  await page.route(
    '**/me/library/operations',
    async (route) => {
      const real = await route.fetch()
      assert.equal(real.status(), 200)
      await route.abort()
    },
    { times: 1 },
  )
  await assert.rejects(call(page, lost), /fetch|network|load failed/i)
  const replay = await call(peer, lost)
  assert.equal(replay.revision, '6')
  revision = replay.revision
  await apply({ type: 'save', ids: [0] })
  const undone = await apply({ type: 'undo', target: lost.operationId })
  assert.equal(undone.undo.skipped.length, 2)
  assert.deepEqual(await call(peer, lost), replay)
  const before = await call(page)
  assert.deepEqual(before.saved, [10001, 0])
  assert.deepEqual(before.bookmarks, ['winter-watch'])
  assert.deepEqual(
    before.folders.map((f) => f.ids),
    [[], [10001]],
  )
  await submit('login', name, 200)
  assert.deepEqual(await call(peer), before)
  await submit('login', name + '2', 200)
  assert.deepEqual(await call(page), { revision: '0', saved: [], bookmarks: [], folders: [] })
  console.log(name, 'transactional library, lost response, partial Undo and switch passed')
}
