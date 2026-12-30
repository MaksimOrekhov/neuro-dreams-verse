import test from 'node:test'
import assert from 'node:assert/strict'
import {
  eligible,
  attribution,
  visit,
  duration,
  readChoice,
  idle,
} from '../src/analytics/policy.ts'
import { track, connect, transferEvent } from '../src/analytics/events.ts'
const random = () => crypto.randomUUID()
const id = random()
const now = Date.now()
const site = 'https://ndverse.net/'
const key = 'phc_' + 'a'.repeat(44)
test('only the production ndverse.net origin accepts a public project token', () => {
  for (const mode of ['development', 'origin', 'regression'])
    assert.equal(eligible(mode, new URL(site), key), undefined)
  for (const url of [
    'https://maksimorekhov.github.io/other/',
    'http://127.0.0.1:4189',
    'https://maksimorekhov.github.io/neuro-dreams-verse/',
    'http://ndverse.net/',
    'https://www.ndverse.net/',
    'https://ndverse.net:8443/',
    'https://ndverse.net.example.org/',
    'blob:https://ndverse.net/uuid',
  ])
    assert.equal(eligible('production', new URL(url), key), undefined)
  for (const k of ['', 'phx_' + key])
    assert.equal(eligible('production', new URL(site), k), undefined)
  for (const path of ['', 'gallery?q=private', 'wallpapers/pearl-orbit/', 'avatar/pearl-orbit'])
    assert.equal(eligible('production', new URL(path, site), key), 'eu')
})
test('untrusted URLs reduce to a known channel and public campaign', () => {
  const slugs = new Set(['silver-and-thorn'])
  assert.deepEqual(
    attribution(
      new URL(site + '?email=private&utm_campaign=private&utm_source=unknown'),
      'https://t.co/secret',
      slugs,
    ),
    { source: 'x', campaign: 'none' },
  )
  assert.deepEqual(
    attribution(
      new URL(site + '?utm_source=x&utm_campaign=silver-and-thorn'),
      'https://private.example/a',
      slugs,
    ),
    { source: 'x', campaign: 'silver-and-thorn' },
  )
})
test('malformed, future, expired and negative choices cannot authorize', () => {
  for (const value of [
    null,
    '{',
    ...['decline', 'exclude', 'bad'].map((choice) => JSON.stringify({ choice, id, time: now })),
  ])
    assert.equal(readChoice(value, now)?.id, undefined)
  const choice = JSON.stringify({ choice: 'allow', id, time: now })
  assert.equal(readChoice(choice, now).id, id)
  for (const time of [now - 1, now + duration]) assert.equal(readChoice(choice, time), undefined)
})
test('one visit across tabs and navigation until inactivity or new consent', () => {
  const entry = { source: 'x', campaign: 'none' },
    slugs = new Set()
  const next = (raw, owner, time) => visit(raw, owner, time, entry, random, slugs)
  const start = next(null, id, now)
  const raw = JSON.stringify(start)
  assert.equal(next(raw, id, now + idle - 1).id, start.id)
  assert.notEqual(next(raw, id, now + idle).id, start.id)
  assert.notEqual(next(raw, random(), now).id, start.id)
  assert.equal(next(raw.replace('"x"', '"secret"'), id, now).fresh, true)
})
test('transfer reports at most one outcome, never crosses a consent boundary', () => {
  const events = []
  const late = transferEvent(1, 'JPG')
  connect((e) => events.push(e.event))
  late('download_handoff')
  const finish = transferEvent(1, 'WebP')
  finish('download_handoff')
  finish('download_failed')
  const cancel = transferEvent(2, 'JPG')
  connect()
  cancel('download_cancelled')
  assert.deepEqual(events, ['download_requested', 'download_handoff', 'download_requested'])
  connect(() => {
    throw Error()
  })
  assert.doesNotThrow(() => track({ event: 'page_view' }))
  connect()
})
