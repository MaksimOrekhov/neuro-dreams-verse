import { baseline, baselineRoot } from '../../test/catalog-v1.mjs'
/* global indexedDB,window,document */
import { stack, origin, fromApp } from '../account-stack.mjs'
import { enable, produce, stage, client } from './producer.mjs'
import { preview } from './review.mjs'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { synthetic } from '../../test/synthetic.mjs'
import { cases } from '../../../app/tests/studio/fixtures.mjs'
const { chromium, expect } = fromApp('@playwright/test')
const shots = process.env.NDV_EVIDENCE
const refresh = async (p) => p.evaluate(() => window.dispatchEvent(new Event('focus')))
const button = (p, name) => p.getByRole('button', { name, exact: true })
async function capture(p, label) {
  if (!shots) return
  for (const [width, height] of [
    [390, 844],
    [1440, 900],
  ]) {
    await p.setViewportSize({ width, height })
    await p.evaluate(async () => {
      await document.fonts.ready
      for (const img of document.images) {
        img.loading = 'eager'
        await img.decode()
      }
    })
    await p.waitForTimeout(240)
    await p.screenshot({
      path: resolve(shots, label + '-' + width + '.png'),
      animations: 'disabled',
    })
  }
}
const cache = (p) =>
  p.evaluate(
    () =>
      new Promise((resolve) => {
        const req = indexedDB.open('ndv.public')
        req.onsuccess = () => {
          const get = req.result.transaction('snapshots').objectStore('snapshots').getAll()
          get.onsuccess = () => {
            req.result.close()
            resolve(get.result[0]?.revision)
          }
        }
      }),
  )
async function gallery(p, entry, shot) {
  const w = entry.works[0]
  const order = async (selector, expected) => {
    const labels = entry.works.map((item) => item.id)
    const tiles = p.locator(selector + ' article[data-work]')
    await expect
      .poll(async () =>
        (await tiles.evaluateAll((nodes) => nodes.map((el) => Number(el.dataset.work)))).filter(
          (name) => labels.includes(name),
        ),
      )
      .toEqual(expected.map((item) => item.id))
  }
  const byId = [...entry.works].sort((a, b) => a.id - b.id)
  await p.goto(origin + '/#/')
  await p.locator('.deck h1').waitFor()
  const releases = '.further > section:first-child'
  await p.locator(releases).getByRole('link', { name: 'Blue Finch', exact: true }).waitFor()
  await order(
    releases,
    entry.release.members
      .slice(0, 4)
      .map((id) => entry.works.find((work) => work.id === id))
      .filter(Boolean),
  )
  await shot(p, 'home')
  await p.goto(origin + '/#/collections/' + entry.release.slug)
  await p.getByRole('heading', { name: entry.release.title }).waitFor()
  await p.locator('.related').waitFor()
  await order('.within > .grid', entry.works)
  await shot(p, 'detail')
  await button(p, 'Save collection, ' + entry.release.title).click()
  await p.goto(origin + '/#/wallpapers?theme=nature&q=bird')
  await p.locator('#open-' + w.id).waitFor()
  await order('.grid', byId.reverse())
  await shot(p, 'wallpapers')
  await button(p, 'Save ' + w.title).click()
  await p.goto(origin + '/#/favorites')
  await p.locator('#open-' + w.id).waitFor()
  if (shots) await p.locator('.notice.show').waitFor({ state: 'hidden' })
  await shot(p, 'saved')
  await button(p, 'New folder').click()
  await p.getByRole('dialog').getByRole('textbox').fill('Garden')
  await button(p, 'Create').click()
  await p.locator('.folders').getByText('Garden').waitFor()
  await p.locator('.notice.show').filter({ hasText: 'Folder created' }).waitFor()
  if (shots) await p.locator('.notice.show').waitFor({ state: 'hidden' })
  await p.goto(origin + '/#/wallpapers?art=' + w.slug)
  await p.locator('.editor [data-act=jpg]:enabled').waitFor()
  await shot(p, 'preview')
  for (const tall of [19.5, 20, 16, 18]) {
    await p.locator('[data-act=device]').click()
    await p.locator('[data-act=device-ratios]').click()
    await p.locator('[role=option][data-value="ratio-' + tall + '"]').click()
    await expect(p.locator('.editor')).toHaveAttribute('data-device', 'ratio-' + tall)
  }
  for (const [locator, format] of [
    [p.locator('.editor [data-act=jpg]'), 'jpg'],
    [p.getByText('Original WebP'), 'webp'],
  ]) {
    const done = p.waitForEvent('download')
    await locator.click()
    const data = await readFile(await (await done).path())
    assert.equal(
      format === 'jpg' ? data.readUInt16BE(0) : data.toString('ascii', 8, 12),
      format === 'jpg' ? 65496 : 'WEBP',
    )
  }
  await p.getByLabel('Back from preview').click()
  await p.goto(origin + '/#/collections')
}
async function run(browser, name, size, iteration, data, root) {
  await stack(
    async ({ query, key, metrics, sweep, stop, start }) => {
      const p = await browser.newPage({
        viewport: { width: 1440, height: 900 },
        reducedMotion: 'reduce',
      })
      p.setDefaultTimeout(20000)
      const shot = name === 'four' && !iteration ? capture : async () => {}
      const send = client(key)
      const draft = await produce(query, name)
      const { input, objects } = draft,
        id = input.operationId
      if (!size)
        assert.deepEqual(
          input.entry.release.members,
          cases.find((c) => c.name === name).expected.members,
        )
      const m = { size: size || 9, name, iteration }
      const measure = async (label, fn) => {
        const start = performance.now()
        const value = await fn()
        m[label] = performance.now() - start
        return value
      }
      const catalog = (tag) =>
        fetch(origin + '/api/v1/catalog', { headers: tag ? { 'If-None-Match': tag } : {} })
      await p.goto(origin + '/#/collections')
      await p.locator('.exhibit').first().waitFor()
      const old = await catalog()
      const before = await old.json()
      const tag = old.headers.get('etag')
      assert.equal((await catalog(tag)).status, 304)
      await shot(p, 'before')
      const peer = await browser.newPage()
      await peer.goto(origin + '/identity.html')
      const cookie = await peer.evaluate(async (password) => {
        const headers = { 'Content-Type': 'application/json', 'X-NDV-Request': '1' },
          body = JSON.stringify({ username: 'library_user', password })
        for (const action of ['register', 'login'])
          await fetch('/api/v1/auth/' + action, { method: 'POST', headers, body })
        return (await fetch('/api/v1/me/library')).status
      }, randomBytes(18).toString('hex'))
      assert.equal(cookie, 200)
      const library = () =>
        peer.evaluate(async () => {
          if (!(await fetch('/api/v1/me/library')).ok) throw Error('Library unavailable')
        })
      await measure('libraryIdle', library)
      await measure('readIdle', async () => {
        await (await catalog()).arrayBuffer()
      })
      await measure('prepare', () => send('prepare', input))
      await measure('stage', () => stage(send, draft))
      if (!size && !iteration) {
        await stop()
        await start()
      }
      const report = await measure('inspect', () => send(id + '/inspect'))
      if (name === 'four' && !iteration) {
        const view = await preview(report, objects)
        try {
          const screen = await browser.newPage({ reducedMotion: 'reduce' })
          await screen.goto(view.info.url)
          await screen.locator('time').first().waitFor({ timeout: 5000 })
          await shot(screen, 'review')
          await screen.locator('nav').evaluate((el) => el.scrollIntoView())
          await shot(screen, 'order')
          await screen
            .locator('.phones')
            .first()
            .evaluate((el) => el.scrollIntoView())
          await shot(screen, 'crops')
          await screen.locator('figure button').first().click()
          await screen.getByRole('dialog').getByRole('button', { name: 'Clean' }).click()
          await screen.keyboard.press('Escape')
          await screen.close()
          assert.equal((await send(id + '/inspect')).reviewId, report.reviewId)
        } finally {
          view.close()
        }
      }
      const confirm = { confirm: 'APPROVE-TEST-' + report.reviewId }
      await send(id + '/approve', confirm)
      const commit = () => send(id + '/commit', confirm)
      const [result] = await Promise.all([
        measure('commit', commit),
        measure('libraryDuring', library),
        measure('readDuring', async () => {
          const res = await catalog()
          assert.equal(res.status, 200)
          const body = await res.json()
          assert.ok(
            [
              before.catalog.works.length,
              before.catalog.works.length + input.entry.works.length,
            ].includes(body.catalog.works.length),
          )
        }),
      ])
      const updated = await measure('catalog', async () => {
        const res = await catalog(tag)
        assert.equal(res.status, 200)
        return res.json()
      })
      assert.equal(updated.revision, result.revision)
      assert.deepEqual(updated.catalog.home, before.catalog.home)
      for (const w of updated.catalog.works.slice(-input.entry.works.length))
        for (const f of Object.values(w.variants)) {
          const res = await fetch(origin + f.url)
          assert.equal(res.status, 200)
          assert.equal((await res.arrayBuffer()).byteLength, f.bytes)
        }
      await measure('visible', async () => {
        await refresh(p)
        await p.locator('.exhibit h2').filter({ hasText: input.entry.release.title }).waitFor()
      })
      await expect.poll(() => cache(p)).toBe(result.revision)
      await shot(p, 'after')
      assert.deepEqual((await send(id)).result, result)
      assert.deepEqual(await measure('replay', commit), result)
      if (!iteration && !size) await gallery(p, input.entry, shot)
      const withdrawn = await measure('rollback', () =>
        send(id + '/rollback', { confirm: 'WITHDRAW-TEST-' + report.reviewId }),
      )
      await refresh(p)
      await expect.poll(() => cache(p)).toBe(withdrawn.revision)
      assert.deepEqual((await (await catalog()).json()).catalog, before.catalog)
      await p.locator('.notice.show').waitFor({ state: 'hidden' })
      await shot(p, 'rollback')
      await measure('sweep', () => sweep())
      console.log(
        'RESULT ' + JSON.stringify({ ...m, ...metrics, rss: process.resourceUsage().maxRSS }),
      )
      await peer.close()
      await p.close()
    },
    enable,
    data ?? baseline,
    root ?? baselineRoot,
  )
}
const browser = await chromium.launch()
try {
  for (const size of process.env.NDV_SCALE ? [1000, 10000] : [0]) {
    const root = size ? await mkdtemp(resolve('node_modules/synthetic-')) : undefined
    try {
      const data = size ? await synthetic(size, root) : undefined
      for (let iteration = 0; iteration < Number(process.env.NDV_REPEAT ?? 1); iteration++)
        for (const name of size ? ['one'] : ['four', 'subset', 'one', 'ten'])
          await run(browser, name, size, iteration, data, root)
    } finally {
      if (root) await rm(root, { recursive: true, force: true })
    }
  }
} finally {
  await browser.close()
}
