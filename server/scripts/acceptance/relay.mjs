import { createServer, connect } from 'node:net'
// Keep test-only drivers on loopback. Nothing is published to the host.
createServer((local) => {
  const upstream = connect(5432, 'db')
  local.on('error', () => upstream.destroy()).on('close', () => upstream.destroy())
  upstream.on('error', () => local.destroy()).on('close', () => local.destroy())
  local.pipe(upstream).pipe(local)
}).listen(55432, '127.0.0.1')
