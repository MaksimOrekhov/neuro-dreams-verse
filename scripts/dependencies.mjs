// Populate a project-scoped volume from the locked Linux install, including after rebuilds.
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { spawn, execFileSync } from 'node:child_process'
import { join } from 'node:path'

// Never clean a developer's host node_modules if this entrypoint is invoked by mistake.
if (import.meta.filename !== '/dependencies.mjs' || process.cwd() !== '/workspace') {
  throw Error('This entrypoint runs only inside the local development image.')
}
const stamp = 'node_modules/.ndv-install'
const key = createHash('sha256')
  .update(process.version + process.arch)
  .update(readFileSync('package-lock.json'))
  .update(readFileSync('package.json'))
  .digest('hex')
let installed
try {
  installed = readFileSync(stamp, 'utf8')
} catch (error) {
  if (error.code !== 'ENOENT') throw error
}
if (installed !== key) {
  rmSync(stamp, { force: true })
  for (const name of readdirSync('node_modules')) {
    rmSync(join('node_modules', name), { recursive: true, force: true })
  }
  execFileSync('cp', ['-a', '/install/node_modules/.', 'node_modules/'])
  writeFileSync(stamp, key)
}
const [command, ...args] = process.argv.slice(2)
const child = spawn(command, args, { stdio: 'inherit', detached: true })
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => process.kill(-child.pid, signal))
}
child.on('exit', (code) => {
  process.exitCode = code ?? 1
})
