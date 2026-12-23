import { chromium } from 'playwright'
import { preview } from 'vite'
import { execFileSync } from 'node:child_process'
import { performance } from 'node:perf_hooks'

const hd = process.argv.includes('--hd')
const server = await preview({
  base: '/neuro-dreams-verse/',
  preview: { host: '127.0.0.1', port: 4192, strictPort: true },
})
try {
  for (let run = 0; run < 3; run++) {
    const browser = await chromium.launch()
    try {
      const session = await browser.newBrowserCDPSession()
      async function memory() {
        if (process.platform !== 'win32') return null
        const { processInfo } = await session.send('SystemInfo.getProcessInfo')
        const ids = processInfo.map((p) => Number(p.id)).join(',')
        return Number(
          execFileSync(
            'powershell.exe',
            [
              '-NoProfile',
              '-Command',
              '(Get-Process -Id ' +
                ids +
                ' -ErrorAction SilentlyContinue | Measure-Object -Property PrivateMemorySize64 -Sum).Sum',
            ],
            { windowsHide: true },
          ).toString(),
        )
      }
      const page = await browser.newPage({
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        reducedMotion: 'reduce',
      })
      page.setDefaultTimeout(10000)
      await page.goto(
        'http://127.0.0.1:4192/neuro-dreams-verse/' + (hd ? 'audit/?sample' : '#/home'),
      )
      await page.locator(hd ? 'main h1' : '.feature h1').waitFor()
      await page.waitForLoadState('networkidle')
      const cold = await page.evaluate(() => {
        const entries = [
          ...performance.getEntriesByType('navigation'),
          ...performance.getEntriesByType('resource'),
        ].filter((e) => e.transferSize)
        return {
          requests: entries.length,
          bytes: entries.reduce((s, e) => s + e.transferSize, 0),
          ms: Math.round(Math.max(...entries.map((e) => e.responseEnd))),
        }
      })
      const home = await memory()
      const start = performance.now()
      await page.locator(hd ? 'main > .primary:first-of-type' : '.feature .primary').click()
      await page.locator('dialog .primary:enabled').waitFor()
      const open = Math.round(performance.now() - start)
      const viewer = await memory()
      const t = performance.now()
      const [file] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('dialog .primary').click(),
      ])
      await file.path()
      console.log(
        JSON.stringify({
          cold,
          home,
          open,
          viewer,
          jpg: Math.round(performance.now() - t),
          after: await memory(),
        }),
      )
    } finally {
      await browser.close()
    }
  }
} finally {
  server.httpServer.close()
}
