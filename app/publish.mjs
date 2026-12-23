// GitHub Pages serves the main branch root. Only mirror this build's files.
import { cpSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
cpSync('dist', root, { recursive: true })
