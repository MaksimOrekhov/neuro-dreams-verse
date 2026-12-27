import { parseArgs } from 'node:util'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile, readFile, realpath, readdir } from 'node:fs/promises'
import { join, resolve, sep, dirname, relative, isAbsolute } from 'node:path'
import { Client } from 'pg'
import { settings, assertReady } from '../../src/bootstrap.ts'
import { LocalStorage } from '../../src/media/local.ts'
import { IntegrityError } from '../../src/media/storage.ts'
import { hash, publicRoot, ImportError } from '../catalog/source.mts'
import { approved, exportHistory, requireMatch } from './source.mjs'
import { migrate } from './engine.mjs'
import { fingerprint } from '../catalog/snapshot.mts'

const [action, ...args] = process.argv.slice(2)
function human(report) {
  const lines = []
  for (const [key, value] of Object.entries(report)) {
    if (key === 'plan') {
      const { source, target, postgres, disk, copy } = value
      const { checksums, ...summary } = source
      for (const [section, fields] of Object.entries({ summary, target, postgres, disk })) {
        lines.push('', '[' + section + ']')
        for (const [k, v] of Object.entries(fields)) lines.push(k.padEnd(20) + JSON.stringify(v))
      }
      lines.push('', '[WebP] SHA-256   bytes   dimensions   disposition   source')
      const missing = new Set(copy)
      for (const f of checksums)
        lines.push(
          [
            f.sha256,
            f.bytes,
            f.width + 'x' + f.height,
            missing.delete(f.sha256) ? 'copy' : 'reuse',
            f.url,
          ].join('  '),
        )
    } else if (key === 'capacity') {
      lines.push('', '[Capacity] ' + value.storageLayout + ' (bytes)')
      for (const name of ['media', 'database']) {
        const { requiredBytes, availableBytes, minimumBytes } = value[name]
        lines.push(
          name.padEnd(20) +
            `required=${requiredBytes} available=${availableBytes ?? 'unknown'} minimum=${minimumBytes}`,
        )
      }
      lines.push('sufficient          ' + (value.sufficient ?? 'unconfirmed'))
      if (report.warnings.includes('confirm_database_space_separately'))
        lines.push(
          'Verify PostgreSQL capacity separately. The media check includes the database reserve.',
        )
    } else lines.push(key.padEnd(20) + JSON.stringify(value))
  }
  return lines.join('\n') + '\n'
}
async function run() {
  const { values } = parseArgs({
    args,
    options: { plan: { type: 'string' }, expect: { type: 'string' }, out: { type: 'string' } },
  })
  const output = resolve(values.out ?? '.local/migration/' + randomUUID())
  // Check even the existing prefix before creating any report directory.
  let parent = dirname(output)
  while (true) {
    try {
      parent = await realpath(parent)
      break
    } catch (e) {
      if (e.code !== 'ENOENT' || dirname(parent) === parent) throw e
      parent = dirname(parent)
    }
  }
  function outside(root, directory) {
    const rel = relative(root, directory)
    requireMatch(isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep), 'report_overlap')
  }
  for (const root of [process.env.NDV_MEDIA_ROOT, publicRoot].filter(Boolean))
    outside(await realpath(root), parent)
  const dbRoot = process.env.NDV_DB_VOLUME
  if (dbRoot) {
    outside(resolve(dbRoot), output)
    // The operator may have no access to PGDATA. Still protect its configured
    // location and let the capacity check report the missing measurement.
    const physical = await realpath(dbRoot).catch(() => resolve(dbRoot))
    outside(physical, parent)
  }
  await mkdir(dirname(output), { recursive: true, mode: 0o700 })
  await mkdir(output, { mode: 0o700 })
  const save = (file, data) => writeFile(join(output, file), data, { flag: 'wx', mode: 0o600 })
  let report, client
  try {
    if (action === 'export') {
      const { archive, checkout, check } = exportHistory()
      const source = await approved({ archive, check })
      source.check()
      const bundle = { archive, checkout, digest: source.digest }
      await save('history.json', JSON.stringify(bundle))
      report = {
        result: 'exported',
        checkout,
        revision: archive.revision,
        archiveDigest: hash(bundle),
      }
    } else {
      const config = settings()
      const db = config.database
      requireMatch(
        !config.identity &&
          (config.production
            ? db.host === 'db' &&
              db.port === 5432 &&
              db.database === 'ndv' &&
              db.user === 'ndv_migrator'
            : db.host === '127.0.0.1' &&
              db.database === 'ndv_test' &&
              !db.user.endsWith('_runtime')),
        'target',
      )
      client = new Client({ ...db, query_timeout: 120000 })
      client.on('error', () => {
        process.exitCode = 1
      })
      try {
        await client.connect()
      } catch {
        requireMatch(false, 'postgres_unavailable')
      }
      const load = async () => {
        if (!config.production) return approved()
        const bundle = JSON.parse(await readFile('/review/history.json', 'utf8'))
        requireMatch(
          hash(bundle) === process.env.NDV_ARCHIVE_DIGEST &&
            bundle.checkout === process.env.NDV_SOURCE_REVISION,
          'history_mismatch',
        )
        const source = await approved({ archive: bundle.archive })
        requireMatch(source.digest === bundle.digest, 'source_checksum')
        return source
      }
      const ctx = {
        client,
        media: config.media,
        store: new LocalStorage(config.media),
        dbVolume: process.env.NDV_DB_VOLUME,
        load,
      }
      if (action === 'init') {
        requireMatch(!config.production && !values.expect && !values.plan, 'arguments')
        await assertReady(client, ctx.media)
        requireMatch(
          (await fingerprint(client.query.bind(client))).empty &&
            !(await readdir(ctx.media)).length,
          'target_not_empty',
        )
        report = { result: 'initialized', storage: await ctx.store.initialize() }
      } else
        report = await migrate(ctx, action, {
          report: values.plan ? JSON.parse(await readFile(values.plan, 'utf8')) : undefined,
          expect: values.expect,
        })
    }
  } catch (e) {
    const code =
      e.reason ??
      (e instanceof IntegrityError
        ? 'media_integrity'
        : e instanceof ImportError
          ? e.message
          : [
                'storage_mismatch',
                'initialization_required',
                'invalid_marker',
                'storage_unavailable',
              ].includes(e.message)
            ? e.message
            : ['ENOSPC', 'ECONNREFUSED', 'ENOENT', 'EACCES', '55P03', '23505'].includes(e.code)
              ? e.code
              : 'invalid_source_or_destination')
    report = { result: 'blocked', conflicts: [code] }
  } finally {
    await client?.end()
  }
  await save('report.json', JSON.stringify(report, null, 2) + '\n')
  await save('report.txt', human(report))
  console.log(JSON.stringify({ output, ...report }))
  if (report.result === 'blocked') process.exitCode = 1
}
run().catch(() => {
  console.error('Check CLI arguments, credentials and a new private report directory.')
  process.exitCode = 1
})
