import { readMigrationFiles } from 'drizzle-orm/migrator'
import { join } from 'node:path'

export const migrations = readMigrationFiles({ migrationsFolder: join(__dirname, '../../drizzle') })
export const hashes = migrations.map((m) => m.hash)
if (!hashes.length) throw Error('Missing catalog migrations')
