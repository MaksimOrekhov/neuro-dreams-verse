import { execFileSync } from 'node:child_process'
const run = (...args) =>
  execFileSync(process.execPath, ['--import', 'tsx', ...args], { stdio: 'inherit' })
run('scripts/acceptance/catalog.mjs')
for (const script of ['identity-browser', 'account-browser', 'account-review'])
  run('scripts/' + script + '.mjs')
run('--test', '--test-name-pattern=reject corruption', 'scripts/backup/test.mjs')
