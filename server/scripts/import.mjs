import { owner } from './owner.mjs'

const args = process.argv.slice(2)
const json = args.includes('--json')
function show(value) {
  if (json) console.log(JSON.stringify(value))
  else
    for (const [key, v] of Object.entries(value))
      console.log(key.padEnd(16), typeof v === 'object' ? JSON.stringify(v) : v)
}
async function run() {
  const expect = args.find((a) => a.startsWith('--expect='))?.slice(9)
  if (
    args.some(
      (a) => !['--apply', '--dry-run', '--json'].includes(a) && !/^--expect=[a-f0-9]{64}$/.test(a),
    ) ||
    args.filter((a) => ['--apply', '--dry-run'].includes(a)).length > 1 ||
    args.filter((a) => a.startsWith('--expect=')).length > 1
  )
    throw Error('options')
  const { live } = await import('../../app/src/content/live.ts')
  const { importCatalog } = await import('./catalog/import.mts')
  const { ImportError } = await import('./catalog/source.mts')
  const { client } = owner()
  try {
    await client.connect()
    const report = await importCatalog(client, live, { apply: args.includes('--apply'), expect })
    show(report)
    if (!report.canApply) process.exitCode = 1
  } catch (e) {
    if (!(e instanceof ImportError)) throw e
    show({ canApply: false, result: 'blocked', error: e.message })
    process.exitCode = 1
  } finally {
    await client.end()
  }
}
run().catch((e) => {
  const message =
    e.message === 'options'
      ? 'Use --dry-run or --apply, optionally --json and --expect=<token>'
      : 'Import failed. Check the public source, local ndv owner connection and migrations.'
  show({ result: 'blocked', canApply: false, error: message })
  process.exitCode = 1
})
