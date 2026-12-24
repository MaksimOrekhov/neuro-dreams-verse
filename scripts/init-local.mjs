import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

const template = readFileSync(new URL('../.env.example', import.meta.url), 'utf8')
const env = template.replace(
  /^(NDV_DB_PASSWORD|NDV_RUNTIME_PASSWORD)=(?=\r?$)/gm,
  (key) => key + randomBytes(32).toString('hex'),
)
if (env === template) throw Error('Missing NDV_DB_PASSWORD placeholder')
try {
  writeFileSync(new URL('../.env', import.meta.url), env, { flag: 'wx', mode: 0o600 })
  console.log('Created .env. Keep it private and retain it with your local volumes.')
} catch (error) {
  if (error.code !== 'EEXIST') throw error
  console.error('Existing .env left intact. See docs/backend/README.md for manual setup.')
  process.exitCode = 1
}
