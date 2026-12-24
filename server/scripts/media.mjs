import { owner } from './owner.mjs'
import { parseArgs } from 'node:util'
const [action, ...args] = process.argv.slice(2)
function show(report) {
  if (args.includes('--json')) console.log(JSON.stringify(report))
  else for (const [field, value] of Object.entries(report)) console.log(field.padEnd(16), value)
}
async function run() {
  const { values } = parseArgs({
    args,
    options: {
      apply: { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      expect: { type: 'string' },
      json: { type: 'boolean' },
    },
  })
  if (
    !['sync', 'verify', 'cleanup'].includes(action) ||
    (values.apply && (values['dry-run'] || action === 'verify')) ||
    args.filter((x) => x.startsWith('--expect')).length > 1 ||
    (values.expect !== undefined && !/^[a-f0-9]{64}$/.test(values.expect))
  )
    throw Error('options')
  const { LocalStorage } = await import('../src/media/local.ts')
  const { cleanup, syncMedia } = await import('./catalog/media.mts')
  const { client, root } = owner()
  if (!root) throw Error('root')
  const store = new LocalStorage(root)
  try {
    await client.connect()
    const report = await (action === 'cleanup' ? cleanup : syncMedia)(
      client.query.bind(client),
      store,
      { apply: values.apply, expect: values.expect, verify: action === 'verify' },
    )
    show(report)
    if (!report.canApply) process.exitCode = 1
  } finally {
    await client.end()
  }
}
run().catch((e) => {
  const reason =
    {
      ENOSPC: 'Insufficient space',
      EACCES: 'Access denied',
      EPERM: 'Access denied',
      ENOENT: 'Missing file or directory',
    }[e.code] ??
    {
      stale: 'Run dry-run again and pass --expect=<token>',
      revision: 'Active revision changed',
      source: 'Source digest mismatch',
      catalog: 'Check the imported catalog',
      options: 'Invalid arguments',
      migrations: 'Check migrations',
    }[e.message] ??
    'Check local settings, permissions, source and immutable object integrity'
  show({ canApply: false, result: 'blocked', reason })
  process.exitCode = 1
})
