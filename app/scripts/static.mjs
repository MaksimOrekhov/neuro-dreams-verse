import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
const types = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.xml': 'application/xml',
  '.woff2': 'font/woff2',
}
createServer(async (req, res) => {
  let path = new URL(req.url, 'http://localhost').pathname.replace(/^\/neuro-dreams-verse\//, '/')
  if (path.endsWith('/')) path += 'index.html'
  try {
    if (!/^\/[\w./-]+$/.test(path) || path.includes('..')) throw Error()
    const bytes = await readFile((process.argv[2] || 'dist') + path)
    res.writeHead(200, { 'Content-Type': types[extname(path)] || 'text/plain' })
    res.end(bytes)
  } catch {
    res.writeHead(404)
    res.end()
  }
}).listen(Number(process.argv[3] || 4191), '127.0.0.1')
