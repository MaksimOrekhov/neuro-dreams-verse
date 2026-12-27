import { expect, test } from '@playwright/test'
import { existsSync } from 'node:fs'
import { ready, seed } from './helpers'

const pages = {
  home: './#/home',
  wallpapers: './#/wallpapers',
  collections: './#/collections',
  gothic: './#/collections/gothic',
  favorites: './#/favorites',
  preview: './#/wallpapers?art=moonveil',
  moonlight: './design-system/',
}
for (const [width, height] of [
  [320, 568],
  [390, 844],
  [768, 1024],
  [959, 820],
  [960, 820],
  [1366, 768],
  [1440, 900],
]) {
  for (const [name, path] of Object.entries(pages)) {
    test(name + ' at ' + width, async ({ page }, info) => {
      await page.setViewportSize({ width, height })
      await seed(page, {
        saved: [0, 1, 6],
        folders: [{ id: 'demo', name: 'Portraits', ids: [0] }],
        collections: ['Nature'],
      })
      // Keep the lock-screen date stable across days and time zones.
      await page.clock.setFixedTime(new Date('2026-12-27T09:41:00Z'))
      await page.goto(path)
      await ready(page)
      if (name === 'preview') await expect(page.locator('.editor [data-act=jpg]')).toBeEnabled()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      )
      // Keep the previous UI references intact for rollback review.
      // The internal component demo still uses its existing references.
      const file = (name === 'moonlight' ? '' : 'r2-') + name + '-' + width + '.png'
      if (!existsSync(info.snapshotPath(file)) && info.config.updateSnapshots === 'none') {
        // Report a missing baseline for human review, never approve it on a test run.
        await page.screenshot({
          path: info.outputPath('candidate', file),
          animations: 'disabled',
          caret: 'hide',
        })
      }
      await expect(page).toHaveScreenshot(file)
    })
  }
}
