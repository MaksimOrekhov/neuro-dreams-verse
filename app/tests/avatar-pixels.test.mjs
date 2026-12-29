import test from 'node:test'
import assert from 'node:assert/strict'
import { compareAvatarPixels } from '../e2e/avatarPixels.ts'

const image = (...bytes) => ({ width: bytes.length / 4, height: 1, data: Uint8Array.from(bytes) })

test('only adjacent straight RGB values encoding the same premultiplied pixel match', () => {
  const a = image(1, 2, 1, 128)
  const b = image(2, 1, 2, 128)
  assert.equal(compareAvatarPixels(a, a), 0)
  assert.equal(compareAvatarPixels(a, b), 1)
  assert.equal(compareAvatarPixels(b, a), 1)
})

for (const [reason, a, b] of [
  ['opaque RGB', image(1, 2, 3, 255), image(1, 2, 4, 255)],
  ['transparent RGB', image(1, 2, 3, 0), image(1, 3, 3, 0)],
  ['alpha', image(1, 2, 3, 128), image(1, 2, 3, 129)],
  ['premultiplied value', image(2, 2, 3, 128), image(3, 2, 3, 128)],
  ['two levels even at low alpha', image(1, 2, 3, 1), image(3, 2, 3, 1)],
  ['shifted pixels', image(2, 0, 0, 255, 0, 0, 0, 255), image(0, 0, 0, 255, 2, 0, 0, 255)],
  ['truncated buffer', image(1, 2, 3, 4), { ...image(1, 2, 3), width: 1 }],
]) {
  test('avatar PNG rejects changes to ' + reason, () => {
    assert.throws(() => compareAvatarPixels(a, b), assert.AssertionError)
  })
}

test('avatar PNG rejects a different geometry even with identical bytes', () => {
  const a = image(0, 0, 0, 0, 1, 2, 3, 255)
  assert.throws(() => compareAvatarPixels(a, { ...a, width: 1, height: 2 }), /width/)
  assert.throws(() => compareAvatarPixels(a, { ...a, height: 2 }), /height/)
})
