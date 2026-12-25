/* global window,document,HTMLImageElement,CanvasRenderingContext2D,MutationObserver,requestAnimationFrame */
import assert from 'node:assert/strict'
import { describe, test, before, after } from 'node:test'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fromApp } from '../account-stack.mjs'
import { fixture } from './review-fixture.mjs'

const { chromium, firefox, webkit, expect } = fromApp('@playwright/test')
const { AxeBuilder } = fromApp('@axe-core/playwright')
const shots = process.env.NDV_EVIDENCE
const first = '**/holly-archer-v1-download.webp'
const second = '**/art0.webp'
const deny = (status) => (route) => route.fulfill({ status, body: '' })
const delay = () => Promise.withResolvers()

for (const engine of [chromium, firefox, webkit]) {
  describe(engine.name(), () => {
    let browser
    const sessions = new Map()
    before(async () => {
      browser = await engine.launch()
    })
    after(async () => {
      for (const { view } of sessions.values()) view.close()
      await browser.close()
    })
    function scenario(name, count, run) {
      test(name, async () => {
        const context = await browser.newContext({
          reducedMotion: 'reduce',
          viewport: { width: 390, height: 844 },
        })
        try {
          if (!sessions.has(count)) sessions.set(count, await fixture(count, false, 0, count === 1))
          const { view } = sessions.get(count)
          const p = await context.newPage()
          p.setDefaultTimeout(10000)
          const summary = p.locator('#summary')
          const retry = summary.getByRole('button', { name: 'Retry failed previews' })
          const requests = []
          p.on('request', (req) => {
            if (req.resourceType() === 'fetch')
              requests.push(new URL(req.url()).pathname.split('/').at(-1))
          })
          await p.addInitScript(() => {
            window.falseReady = false
            new MutationObserver(() => {
              const el = document.querySelector('#summary')
              if (
                el &&
                document.querySelector('.device:not([data-state="ready"])') &&
                /Ready for confirmation|Inspection complete/.test(el.textContent)
              )
                window.falseReady = true
            }).observe(document, {
              subtree: true,
              childList: true,
              attributes: true,
              characterData: true,
            })
          })
          const open = () => p.goto(view.info.url, { waitUntil: 'domcontentloaded' })
          async function check(ready, errors = 0) {
            const total = count * 4
            const complete = ready === total
            await expect(summary.locator('.progress')).toContainText(
              ready + ' of ' + total + ' previews ready',
              { timeout: 12000 },
            )
            await expect(summary.locator('.eyebrow')).toHaveText(
              errors
                ? 'Inspection incomplete'
                : complete
                  ? 'Inspection complete'
                  : 'Preparing previews',
            )
            await expect(summary.locator('dd').nth(1)).toHaveText(String(ready))
            await expect(p.locator('.device')).toHaveCount(total)
            await expect(p.locator('.device[data-state=error]')).toHaveCount(errors)
            await expect(summary.getByText(/Ready for confirmation/)).toHaveCount(
              complete && count === 1 ? 1 : 0,
            )
            if (errors) {
              await expect(summary.locator('.progress')).toContainText(errors + ' unavailable')
              await expect(summary.locator('.failures p')).toHaveText(
                'Some previews could not be displayed. Resolve these issues before confirming.',
              )
            }
          }
          async function shot(label) {
            if (engine !== chromium || !shots) return
            const dir = resolve(shots, 'screenshots')
            await mkdir(dir, { recursive: true })
            for (const [width, height] of [
              [320, 568],
              [390, 844],
              [768, 1024],
              [1440, 900],
            ]) {
              await p.setViewportSize({ width, height })
              await p.evaluate(async () => {
                await document.fonts.ready
                await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))
              })
              assert.ok(
                await p.evaluate(
                  () =>
                    document.documentElement.scrollWidth <= document.documentElement.clientWidth,
                ),
              )
              await summary.screenshot({
                path: resolve(dir, label + '-' + width + '.png'),
                animations: 'disabled',
              })
            }
          }
          await run({ p, open, check, retry, summary, requests, shot })
          assert.equal(await p.evaluate(() => window.falseReady), false)
        } catch (e) {
          const redact = (value) =>
            String(value).replace(/http:\/\/127\.0\.0\.1:\d+\/[^\s]+/g, '[private]')
          e.message = redact(e.message)
          e.stack = redact(e.stack)
          throw e
        } finally {
          await context.close()
        }
      })
    }
    for (const [name, handler] of [
      ['HTTP 404', deny(404)],
      ['HTTP 503', deny(503)],
      ['connection reset', (r) => r.abort('connectionreset')],
      [
        'corrupt WebP',
        (r) =>
          r.fulfill({ status: 200, contentType: 'image/webp', body: Buffer.from('RIFF damaged') }),
      ],
    ])
      scenario(name, 1, async ({ p, open, check, shot }) => {
        await p.route(first, handler)
        await open()
        await check(0, 4)
        if (name === 'HTTP 404') await shot('missing')
      })
    scenario('decode rejection', 1, async ({ p, open, check, retry }) => {
      await p.addInitScript(() => {
        const decode = HTMLImageElement.prototype.decode
        HTMLImageElement.prototype.decode = function () {
          if (this.src.startsWith('blob:')) {
            HTMLImageElement.prototype.decode = decode
            return Promise.reject(Error('decode failed'))
          }
          return decode.call(this)
        }
      })
      await open()
      await check(0, 4)
      await retry.click()
      await check(4)
    })
    scenario(
      'one broken canvas, reuse decoded source on retry',
      1,
      async ({ p, open, check, retry, requests, shot }) => {
        await p.addInitScript(() => {
          const proto = CanvasRenderingContext2D.prototype
          const draw = proto.drawImage
          proto.drawImage = function (...args) {
            if (this.canvas.closest('figure')) {
              proto.drawImage = draw
              throw Error('canvas unavailable')
            }
            return draw.apply(this, args)
          }
        })
        await open()
        await check(3, 1)
        await shot('single')
        await retry.click()
        await check(4)
        assert.equal(requests.length, 1)
      },
    )
    scenario('one slow image', 4, async ({ p, open, check, shot }) => {
      const gate = delay()
      await p.route(second, async (r) => {
        await gate.promise
        await r.continue()
      })
      await open()
      await check(12)
      await shot('loading')
      gate.resolve()
      await check(16)
    })
    scenario(
      'multiple unavailable works and accessible links',
      4,
      async ({ p, open, check, summary, shot }) => {
        await p.route(first, deny(404))
        await p.route(second, deny(503))
        await open()
        await check(8, 8)
        const links = summary.locator('.failures a')
        await expect(links).toHaveCount(2)
        await shot('multiple')
        const { violations } = await new AxeBuilder({ page: p }).analyze()
        assert.deepEqual(
          violations.map((v) => v.id),
          [],
        )
        await links.last().focus()
        await p.keyboard.press('Enter')
        await expect(p.locator('#work-1')).toBeInViewport()
      },
    )
    scenario(
      'keyboard retry preserves scroll, successful frames and Clean',
      4,
      async ({ p, open, check, retry, requests }) => {
        let n = 0
        await p.route(first, (r) => (n++ ? r.continue() : deny(503)(r)))
        await open()
        await check(12, 4)
        await p.locator('#work-1').getByRole('button', { name: 'Clean' }).click()
        await p.evaluate(() => {
          window.kept = document.querySelector('#work-1 canvas')
        })
        await retry.focus()
        await p.evaluate(
          () => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))),
        )
        const pos = await p.evaluate(() => window.scrollY)
        const current = await p.locator('[aria-current]').getAttribute('href')
        await p.keyboard.press('Enter')
        await check(16)
        assert.ok(
          await p.evaluate(
            (y) =>
              Math.abs(window.scrollY - y) < 2 &&
              window.kept === document.querySelector('#work-1 canvas'),
            pos,
          ),
        )
        assert.equal(await p.locator('[aria-current]').getAttribute('href'), current)
        await expect(p.locator('.screen')).toHaveCount(0)
        assert.equal(requests.length, 5)
      },
    )
    scenario(
      'failed retry and rapid repeated click',
      1,
      async ({ p, open, check, retry, requests }) => {
        const gate = delay()
        let n = 0
        await p.route(first, async (r) => {
          if (n++) await gate.promise
          await deny(503)(r)
        })
        await open()
        await check(0, 4)
        await retry.evaluate((b) => {
          b.click()
          b.click()
        })
        await check(0)
        await expect(p.locator('.failures button')).toBeDisabled()
        gate.resolve()
        await check(0, 4)
        await expect(retry).toBeEnabled()
        assert.equal(requests.length, 2)
      },
    )
    scenario(
      'partial recovery followed by complete recovery',
      4,
      async ({ p, open, check, shot, retry, requests, summary }) => {
        let a = 0,
          b = 0
        await p.route(first, (r) => (a++ ? r.continue() : deny(404)(r)))
        await p.route(second, (r) => (b++ >= 2 ? r.continue() : deny(503)(r)))
        await open()
        await check(8, 8)
        await retry.click()
        await check(12, 4)
        await expect(summary.locator('.failures a')).toHaveText(/Moonveil/)
        await shot('partial')
        await retry.click()
        await check(16)
        await shot('recovered')
        assert.deepEqual([a, b, requests.length], [2, 3, 7])
      },
    )
    scenario(
      'zoom reuses one frame and closes with Escape',
      10,
      async ({ p, open, check, requests, retry }) => {
        await open()
        await check(40)
        const button = p.locator('figure button').first()
        await button.click()
        await expect(p.locator('dialog .device')).toBeVisible()
        await check(40)
        await p.locator('dialog canvas').dispatchEvent('contextlost')
        await check(39, 1)
        await p.keyboard.press('Escape')
        await expect(button).toBeFocused()
        await check(39, 1)
        await retry.click()
        await check(40)
        assert.equal(requests.length, 4)
      },
    )
    scenario('Clean and Lock do not clear failures', 4, async ({ p, open, check }) => {
      await p.route(first, deny(404))
      await open()
      await check(12, 4)
      for (const name of ['Clean', 'Lock']) {
        await p.locator('#work-0').getByRole('button', { name, exact: true }).click()
        await check(12, 4)
        await expect(p.locator('.screen')).toHaveCount(name === 'Lock' ? 12 : 0)
      }
    })
    scenario('resize detects and retains failed redraw', 1, async ({ p, open, check, retry }) => {
      await open()
      await check(4)
      await p.evaluate(() => {
        const proto = CanvasRenderingContext2D.prototype
        const draw = proto.drawImage
        proto.drawImage = function () {
          proto.drawImage = draw
          throw Error('redraw')
        }
      })
      await p.setViewportSize({ width: 768, height: 1024 })
      await check(3, 1)
      await p.setViewportSize({ width: 320, height: 568 })
      await check(3, 1)
      await retry.click()
      await check(4)
    })
    scenario(
      'late failure from expired decode cannot overwrite retry',
      1,
      async ({ p, open, check, retry }) => {
        await p.addInitScript(() => {
          const timer = window.setTimeout
          window.setTimeout = (fn, ms, ...args) => {
            if (ms === 30000) window.expire = fn
            return timer(fn, ms, ...args)
          }
          const proto = HTMLImageElement.prototype
          const decode = proto.decode
          proto.decode = function () {
            proto.decode = decode
            return new Promise((ok, reject) => {
              window.late = () => reject(Error('obsolete decode'))
            })
          }
        })
        await open()
        await p.waitForFunction(() => !!window.late)
        await check(0)
        await p.evaluate(() => window.expire())
        await check(0, 4)
        await retry.click()
        await check(4)
        await p.evaluate(() => {
          window.late()
          return new Promise((ok) => requestAnimationFrame(ok))
        })
        await check(4)
      },
    )
    scenario('32 works, shared files, every frame ready', 32, async ({ open, check, requests }) => {
      await open()
      await check(128)
      assert.equal(requests.length, 4)
    })
  })
}
