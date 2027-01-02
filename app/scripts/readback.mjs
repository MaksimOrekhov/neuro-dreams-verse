import { existsSync, readFileSync } from 'node:fs'
import { chromium, expect } from '@playwright/test'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual as same } from 'node:util'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
import { receipt } from './receipt.ts'
import { collectionPath, wallpaperPath } from '../src/publicLinks.ts'
import { publicEditions } from '../src/content/publicCatalog.ts'
import history from '../src/content/published.json' with { type: 'json' }
const entries = publicEditions(history)
const source = new URL('../desktop/catalog.json', import.meta.url)
const published =
  process.env.NDV_DESKTOP_ENABLED === 'true' && existsSync(source)
    ? JSON.parse(readFileSync(source, 'utf8'))
    : undefined
export async function verifyLive(
  expected,
  url,
  request = fetch,
  attempts = 6,
  pause = 5000,
  desktop,
) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const get = async (path) => {
        const response = await request(new URL(path, url), {
          cache: 'no-store',
          redirect: 'error',
          signal: AbortSignal.timeout(10000),
        })
        if (!response.ok) throw Error('Unreachable')
        return response
      }
      const marker = await (await get('revision.json?rev=' + expected.revision)).json()
      if (marker.revision === expected.revision) {
        if (!same(marker, expected)) return 'mismatch'
        const checkPage = async (path) => {
          const html = await (await get(path)).text()
          if (path !== './' && !html.includes('data-path="' + path.slice(0, -10) + '"'))
            throw Error('Wrong static page')
          if (!html.includes('id="app"') || !html.includes('content="' + expected.revision + '"'))
            throw Error('Missing or stale app')
        }
        const checkAsset = async (asset) => {
          const bytes = Buffer.from(await (await get(asset.url)).arrayBuffer())
          if (
            bytes.length !== asset.bytes ||
            createHash('sha256').update(bytes).digest('hex') !== asset.sha256
          )
            throw Error('Asset mismatch')
        }
        await checkPage('./')
        // Hash fragments resolve to the same shell over HTTP. Check the real
        // canonical documents and retain verifyRoutes for the client router.
        const checks = []
        if (desktop) {
          const catalog = await get('desktop/catalog.json')
          if ((await catalog.text()) !== JSON.stringify(desktop)) return 'mismatch'
          for (const { works } of desktop.editions)
            for (const w of works)
              for (const f of [w.thumb, w.preview, ...Object.values(w.downloads)])
                checks.push(() => checkAsset({ ...f, url: 'desktop/' + f.path }))
        }
        for (const r of expected.releases) {
          for (const link of r.links) {
            const path = link.startsWith('#/collections/')
              ? collectionPath(link.slice('#/collections/'.length))
              : wallpaperPath(new URL(link.slice(1), url).searchParams.get('art'))
            checks.push(() => checkPage(path + 'index.html'))
          }
          const assets =
            r === expected.releases.at(-1)
              ? r.assets
              : [r.assets.find((a) => a.url.endsWith('-download.webp'))]
          for (const asset of assets) checks.push(() => checkAsset(asset))
        }
        for (let i = 0; i < checks.length; i += 4)
          await Promise.all(checks.slice(i, i + 4).map((check) => check()))
        return 'verified'
      }
      if (attempt === attempts - 1) return 'timeout'
    } catch (error) {
      if (attempt === attempts - 1) return error.name === 'TimeoutError' ? 'timeout' : 'unreachable'
    }
    await new Promise((resolve) => setTimeout(resolve, pause))
  }
  return 'timeout'
}

// HTTP requests do not transmit the hash. Exercise Vue Router in a real browser too.
async function expand(tiles, more, count) {
  // R2 appends bounded batches. Verify every publication, including later pages.
  if (count) await expect(tiles.first()).toBeVisible()
  while ((await tiles.count()) < count) {
    const before = await tiles.count()
    await more.click()
    await expect.poll(() => tiles.count()).toBeGreaterThan(before)
  }
  await expect(tiles).toHaveCount(count)
  return tiles
}

export function expandGrid(page, selector, count) {
  return expand(
    page.locator(selector + ' > .grid > article[data-work]'),
    page.locator(selector + ' > .more button'),
    count,
  )
}
export async function expandCollections(page, count) {
  await expect(page.locator('h1')).toHaveText('Collections')
  return expand(
    page.locator('.exhibit a[href^="#/collections/"]'),
    page.getByRole('button', { name: 'Show more collections' }),
    count,
  )
}

export async function verifyRoutes(browser, url, records = entries) {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
  })
  try {
    if (records === entries) {
      await page.goto(new URL('#/collections', url).href)
      await expandCollections(page, entries.length)
      await page.goto(new URL('#/wallpapers', url).href)
      await expect(page.locator('h1')).toHaveText('Gallery')
      await expandGrid(page, '.wrap', entries.flatMap((e) => e.works).length)
    }
    if (records === entries && process.env.NDV_DESKTOP_ENABLED === 'true') {
      const works = published?.editions.flatMap((e) => e.works) ?? []
      if (works.length) {
        await page.locator('#desktop-entry').click()
        await expect(page.locator('.desktop-page .tile').first()).toBeVisible()
        for (const work of works) {
          await page.goto(new URL('#/desktop?view=' + work.slug, url).href)
          await expect(page.locator('.detail h1')).toHaveText(work.title)
          const trigger = page.locator('.detail').getByRole('button', { name: /^Resolution,/ })
          await trigger.click()
          const choices = page.getByRole('listbox', { name: 'Resolution' }).getByRole('option')
          await expect(choices).toHaveCount(Object.keys(work.downloads).length)
          await choices.first().click()
          await expect(trigger).toHaveAttribute('aria-expanded', 'false')
        }
        // The viewer temporarily coexists with the gallery heading on navigation.
        await page.goto(new URL('#/desktop', url).href)
        await expect(page.locator('.detail')).toHaveCount(0)
      } else {
        await page.locator('#desktop-entry').click()
        await expect(page.getByText('The first desktop release will appear here.')).toBeVisible()
        await expect(
          page.locator('.desktop-page .tile, .scene img, .desktop-page [download]'),
        ).toHaveCount(0)
      }
    }
    for (const { release, works } of records) {
      await page.goto(new URL('#/collections/' + release.slug, url).href)
      await expect(page.locator('h1')).toHaveText(release.title)
      await expandGrid(page, '.collection .within', release.members.length)
      for (const work of works) {
        await page.goto(new URL('#/wallpapers?art=' + work.slug, url).href)
        await expect(page.locator('.editor h1')).toHaveText(work.title)
        await expect(page.locator('.editor a[download]')).toHaveAttribute(
          'href',
          work.variants.download.url,
        )
        await expect(page.locator('.editor [data-act=jpg]')).toBeEnabled()
      }
    }
  } finally {
    await page.close()
  }
}
async function checkPages(expected, url) {
  const status = await verifyLive(expected, url, fetch, 6, 5000, published)
  if (status !== 'verified') return status
  const browser = await chromium.launch()
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await verifyRoutes(browser, url)
        return 'verified'
      } catch (error) {
        if (attempt === 2) return error.name === 'TimeoutError' ? 'timeout' : 'route-failure'
        await new Promise((resolve) => setTimeout(resolve, 3000))
      }
    }
  } finally {
    await browser.close()
  }
}
export async function deployment(expected, url, current, verify = verifyLive) {
  if ((await current()) !== expected.revision) return 'superseded'
  const status = await verify(expected, url)
  return (await current()) === expected.revision ? status : 'superseded'
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const revision = process.env.GITHUB_SHA
  if (!/^[a-f0-9]{40}$/.test(revision)) throw Error('Expected main deployment SHA')
  const current = () =>
    execFileSync(
      'gh',
      ['api', 'repos/' + process.env.GITHUB_REPOSITORY + '/commits/main', '--jq', '.sha'],
      { encoding: 'utf8' },
    ).trim()
  const expected = { revision, releases: entries.map((e) => receipt(e, 'public')) }
  const state = await deployment(expected, process.argv[2], current, checkPages)
  console.log(JSON.stringify({ state, ...expected }))
  if (state !== 'verified') process.exitCode = 1
}
