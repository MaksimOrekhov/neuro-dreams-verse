import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import assert from 'node:assert/strict'
const run = promisify(execFile)
export async function containers(names) {
  const docker = async (...args) =>
    (await run('docker', args, { timeout: 4000, maxBuffer: 4 * 1024 ** 2 })).stdout
  const result = []
  assert.ok(
    names.length > 0 &&
      names.length <= 8 &&
      names.every((n) => /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(n)),
    'containers',
  )
  for (const name of names) {
    const line = await docker(
      'inspect',
      '--format',
      '{{.State.Running}} {{.State.OOMKilled}} {{.RestartCount}} {{if .State.Health}}{{.State.Health.Status}}{{end}}',
      name,
    )
    const [running, oom, restarts, health] = line.trim().split(' ')
    result.push({
      running: running === 'true',
      oom: oom === 'true',
      restarts: Number(restarts),
      healthy: !health || health === 'healthy',
    })
  }
  // The first service is the structured API access logger. Never persist raw entries.
  const lines = await docker('logs', '--since', '5m', '--tail', '5000', names[0])
  let requests = 0,
    errors = 0
  for (const line of lines.split('\n')) {
    try {
      const item = JSON.parse(line)
      if (item.operation === 'http' && Number.isInteger(item.status)) {
        requests++
        if (item.status >= 500) errors++
      }
    } catch {
      /* skip non-HTTP lines */
    }
  }
  return { services: result, requests, errors }
}
