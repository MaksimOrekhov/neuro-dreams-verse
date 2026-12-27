import { test, expect, type Page } from '@playwright/test'

const base = process.env.NDV_STATIC_TEST_URL || 'http://127.0.0.1:4191/'
const root = base + 'neuro-dreams-verse/'

async function checkFeedback(page: Page) {
  const toast = page.locator('.notice.show')
  await expect(toast).toBeVisible()
  await expect
    .poll(() =>
      toast.evaluate((notice) => {
        const rect = notice.getBoundingClientRect()
        const issues: string[] = []
        if (
          rect.left < 0 ||
          rect.right > innerWidth ||
          rect.bottom > innerHeight ||
          rect.top < innerHeight / 2
        )
          issues.push('not at the bottom of the viewport')
        for (const control of document.querySelectorAll(
          'h1, .dock, .deck .actions > *, .work .info .actions > *, .work .extra, .enlarge .round, .editor button, .files a, .editor input, .catalog-note',
        )) {
          if (notice.contains(control)) continue
          const box = control.getBoundingClientRect()
          if (
            box.width &&
            box.height &&
            box.bottom > rect.top &&
            box.top < rect.bottom &&
            box.left < rect.right &&
            box.right > rect.left
          ) {
            issues.push(control.getAttribute('data-act') || control.className || control.tagName)
          }
        }
        return issues
      }),
    )
    .toEqual([])
}

test('feedback stays below the title and clear of actions, dock and exports @critical', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => {} } })
  })
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [844, 390],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height })
    await page.goto(root)
    const save = page.locator('.deck [data-act=save]')
    await save.click()
    await checkFeedback(page)
    await page.locator('.notice [data-act=undo]').click()
    await page.goto(root + '#/work/the-crystal-blade')
    const heart = page.locator('.work .info .heart')
    await heart.click()
    await checkFeedback(page)
    await heart.click()
    await checkFeedback(page)
    await page.locator('.notice [aria-label=Dismiss]').click()
    await page.locator('#work-preview').click()
    await page.locator('.editor [data-act=copy]').click()
    await expect(page.locator('.notice')).toContainText('Link copied')
    await checkFeedback(page)
    await page.locator('.notice [aria-label=Dismiss]').click()
    await page.locator('.editor .heart').click()
    await checkFeedback(page)
    await page.locator('.notice [data-act=undo]').click()
  }
})
