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
      adopt: { type: 'boolean' },
      apply: { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      expect: { type: 'string' },
      json: { type: 'boolean' },
    },
  })
  if (
    (action === 'init'
      ? values.apply || values['dry-run'] || values.expect !== undefined
      : values.adopt) ||
    !['init', 'sync', 'verify', 'cleanup'].includes(action) ||
    (values.apply && (values['dry-run'] || action === 'verify')) ||
    args.filter((x) => x.startsWith('--expect')).length > 1 ||
    (values.expect !== undefined && !/^[a-f0-9]{64}$/.test(values.expect))
  )
    throw Error('options')
  const { LocalStorage } = await import('../src/media/local.ts')
  const { initialize, cleanup, syncMedia } = await import('./catalog/media.mts')
  const { client, root } = owner()
  if (!root) throw Error('root')
  const store = new LocalStorage(root)
  try {
    await client.connect()
    const report =
      action === 'init'
        ? await initialize(client.query.bind(client), store, values.adopt)
        : await (action === 'cleanup' ? cleanup : syncMedia)(client.query.bind(client), store, {
            apply: values.apply,
            expect: values.expect,
            verify: action === 'verify',
          })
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
      initialization_required:
        'Run media:init on the intended empty volume or restore its original marker',
      adoption_required: 'Review legacy objects before media:init --adopt',
      storage_unavailable: 'Check the mounted volume and permissions',
      invalid_marker: 'Restore the original storage marker',
      unsupported_storage: 'Unsupported storage format',
      storage_mismatch: 'Reconnect the published volume',
      unpublished: 'No verified storage binding',
      stale: 'Run dry-run again and pass --expect=<token>',
      revision: 'Active revision changed',
      source: 'Source digest mismatch',
      catalog: 'Check the imported catalog',
      options: 'Invalid arguments',
      migrations: 'Check migrations',
    }[e.message] ??
    'Check local settings, permissions, source and immutable object integrity'
  const code = [
    'initialization_required',
    'adoption_required',
    'storage_unavailable',
    'invalid_marker',
    'unsupported_storage',
    'storage_mismatch',
    'unpublished',
    'catalog',
    'revision',
    'stale',
    'source',
    'migrations',
    'options',
  ].includes(e.message)
    ? e.message
    : 'media_error'
  show({ canApply: false, ready: false, result: 'blocked', code, reason })
  process.exitCode = 1
})
