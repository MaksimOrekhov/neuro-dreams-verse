/* global document, innerWidth, indexedDB */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { origin, fromApp } from '../account-stack.mjs'
const { expect } = fromApp('@playwright/test')
const sharp = fromApp('sharp')

export async function gallery(page, work) {
  await page.goto(origin + '/#/')
  await page.locator('.feature').first().waitFor()
  await page.goto(origin + '/#/wallpapers?theme=nature&sort=oldest&q=finch')
  const item = page.getByRole('button', { name: 'Nature ' + work.title, exact: true })
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 860 })
    await item.waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await item.click()
  const dialog = page.locator('dialog')
  await dialog.locator('.primary:enabled').waitFor()
  const button = (name) => dialog.getByRole('button', { name, exact: true })
  for (const name of ['Clean', 'Lock', 'Home', 'Clean']) await button(name).click()
  async function download(control) {
    const event = page.waitForEvent('download')
    await control.click()
    return readFile(await (await event).path())
  }
  for (const ratio of [20, 16, 18, 19.5]) {
    await button('9:' + ratio).click()
    const image = await sharp(await download(dialog.locator('.primary'))).metadata()
    assert.equal(image.format, 'jpeg')
    assert.equal(image.width, Math.round((image.height * 9) / ratio))
  }
  const original = await download(page.getByText('Original WebP'))
  assert.ok(
    work.variants.download.url.endsWith(
      createHash('sha256').update(original).digest('hex') + '.webp',
    ),
  )
  await button('Close preview').click()
  await page.goto(origin + '/#/wallpapers?art=' + work.slug)
  await button('Next wallpaper').click()
  await expect(page).not.toHaveURL(new RegExp('art=' + work.slug))
  await button('Close preview').click()
  console.log('Gallery, four JPEG ratios and original checksum passed')
}

export async function corrupt(page, title) {
  await page.goto(origin + '/#/collections')
  const cover = page.locator('.cover strong').filter({ hasText: title })
  await cover.waitFor()
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise((resolve, reject) => {
            const open = indexedDB.open('ndv.public')
            open.onerror = () => reject(open.error)
            open.onsuccess = () => {
              const tx = open.result.transaction('snapshots', 'readwrite')
              const store = tx.objectStore('snapshots')
              const keys = store.getAllKeys()
              keys.onsuccess = () => {
                for (const key of keys.result) store.put({ body: '{' }, key)
              }
              tx.oncomplete = () => {
                open.result.close()
                resolve(keys.result.length)
              }
              tx.onabort = () => reject(tx.error)
            }
          }),
      ),
    )
    .toBeGreaterThan(0)
  await page.reload()
  await cover.waitFor()
  const path = '**/api/v1/catalog'
  await page.route(path, (r) =>
    r.fulfill({
      status: 200,
      headers: { etag: '"invalid"' },
      contentType: 'application/json',
      body: '{',
    }),
  )
  const bad = page.waitForResponse((r) => r.url().endsWith('/api/v1/catalog'))
  await page.reload()
  assert.equal(await (await bad).text(), '{')
  const note = page.locator('.catalog-note')
  await expect(note).toContainText('saved version')
  await expect(cover).toHaveCount(1)
  await page.unroute(path)
  await note.getByRole('button', { name: 'Retry' }).click()
  await expect(note).toHaveCount(0)
  await cover.waitFor()
  console.log('Recovered from corrupt IndexedDB and invalid HTTP body')
}
