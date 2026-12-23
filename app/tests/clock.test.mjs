import { test } from 'node:test'
import assert from 'node:assert/strict'
import { slideClock } from '../src/clock.ts'

test('paused time does not consume any of the seven seconds', () => {
  const clock = slideClock(7000)
  clock.resume(100)
  clock.pause(3100)
  clock.pause(4500)
  assert.equal(clock.progress(9999), 3 / 7)
  clock.resume(10000)
  clock.resume(11000)
  assert.equal(clock.progress(13999), 6999 / 7000)
  assert.equal(clock.progress(14000), 1)
  assert.equal(clock.progress(16000), 1)
})
test('manual selection while paused starts a fresh, paused slide', () => {
  const clock = slideClock(7000)
  clock.resume(100)
  clock.pause(2100)
  clock.reset(3000)
  assert.equal(clock.progress(5000), 0)
  clock.resume(6000)
  assert.equal(clock.progress(7000), 1 / 7)
  clock.reset(7500)
  assert.equal(clock.progress(7499), 0)
  assert.equal(clock.progress(11000), 0.5)
})
