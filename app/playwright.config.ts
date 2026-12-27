import { defineConfig } from '@playwright/test'

const snapshots = 'http://127.0.0.1:4187/neuro-dreams-verse/'
const baseURL = 'http://127.0.0.1:4186/neuro-dreams-verse/'
// CI splits projects across machines. The local all-project command still
// serves both fixture catalogs and the production build.
const suite = process.env.NDV_E2E_SUITE
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  workers: process.env.CI ? 2 : 3,
  forbidOnly: !!process.env.CI,
  updateSnapshots: 'none',
  snapshotPathTemplate: '{testDir}/snapshots/{platform}/{arg}{ext}',
  reporter: [['list'], ['html', { open: 'never' }]],
  expect: {
    timeout: 7000,
    toHaveScreenshot: {
      animations: 'disabled',
      caret: 'hide',
      threshold: 0.12,
      maxDiffPixelRatio: 0.0005,
    },
  },
  use: {
    baseURL,
    viewport: { width: 390, height: 844 },
    locale: 'en-US',
    timezoneId: 'UTC',
    reducedMotion: 'reduce',
    colorScheme: 'dark',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: 'node scripts/static.mjs',
      url: 'http://127.0.0.1:4191/',
      reuseExistingServer: false,
    },
    {
      command: 'npm run dev -- --host 127.0.0.1 --port 4188 --strictPort',
      env: { VITE_CATALOG_MODE: 'api' },
      url: 'http://127.0.0.1:4188/',
      reuseExistingServer: false,
    },
    { command: 'node scripts/fixtures.mjs combined', url: baseURL, reuseExistingServer: false },
    {
      command:
        'npm run preview -- --base /neuro-dreams-verse/ --host 127.0.0.1 --port 4189 --strictPort',
      url: 'http://127.0.0.1:4189/neuro-dreams-verse/',
      reuseExistingServer: false,
    },
    { command: 'node scripts/fixtures.mjs', url: snapshots, reuseExistingServer: false },
  ].filter(({ url }) => {
    if (!suite) return true
    return suite === 'visual' ? url === snapshots : url !== snapshots
  }),
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' }, testIgnore: /visual\.spec/ },
    { name: 'firefox', use: { browserName: 'firefox' }, grep: /@critical/ },
    { name: 'webkit', use: { browserName: 'webkit' }, grep: /@critical/ },
    {
      name: 'visual',
      use: { browserName: 'chromium', baseURL: snapshots },
      testMatch: /visual\.spec/,
    },
  ],
})
