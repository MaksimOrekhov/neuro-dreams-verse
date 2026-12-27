# NDV-036 · Private backup v2

For NDV-045 automation use the [offsite protocol](offsite-backup.md), [owner guide](backup-owner.md) and [incident runbook](recovery-runbook.md). The manual archive below remains available. The managed vault uses three recent generations plus a verified drill, daily encrypted delivery and a separate custodian for external 7/4/3 retention. Use `backup:prune -- --keep 3 --dry-run` to preview the managed local policy. Automatic local retirement runs only after a fully verified cycle with a protected restore. Never script confirmation of manual plans.

Run from the repository root with Node 22.22, both lockfile installs and a dedicated local PostgreSQL 17 cluster. Use the same checkout and migration bytes for recovery. Keep an offline record of the Git revision alongside the encrypted archive. [Recovery](disaster-recovery.md) covers a blank host. [Operations](operations.md) covers health, tests and measured costs.

```mermaid
flowchart LR
  A[Private CLI] --> B[Shared cleanup lease]
  B --> C[Read-only repeatable read]
  C --> D[Ordered COPY streams]
  C --> E[Immutable object set]
  E --> F[Verify and copy once per SHA-256]
  F --> G[Release cleanup lease]
  D --> H[Read back dumps]
  G --> H
  H --> I[Manifest and COMPLETE]
  I --> J[Rename generation]
  J --> K[Verify and drill]
```

| Source | Recoverable scope |
| --- | --- |
| Git | Nest and Vue, migrations, static release data, public WebPs and build tools |
| Private logical dump | Catalog IDs, order, slugs, identity ledger, allocator, revisions, imports, publication, storage binding, optional rehearsal, users, login verifiers, libraries, ranks, versions, receipts and Undo |
| Private object tree | All registered WebPs including historical versions and referenced unexpired staged rehearsal assets, volume marker |
| Provision separately | Database roles and passwords, operator secrets, offline decryption identity, service configuration |
| Excluded | Sessions, browser guest state, caches, loose orphan files, temporary uploads, WAL, host and cluster configuration |

## Consistency boundary

Acquire shared advisory 25003 **before** the [MVCC snapshot](https://www.postgresql.org/docs/17/transaction-iso.html). Cleanup takes it exclusively. Hold shared 25001 through the SQL phase to coordinate migrations. Normal publishing, withdrawal, sync and library writes can commit concurrently. Read the active receipt, fingerprint, projection, exact URL set and object metadata in the same transaction. Reject an unbound or unready catalog. Stream [PostgreSQL COPY](https://www.postgresql.org/docs/17/sql-copy.html) text by dependency and stable key in UTC. This is a data-only dump for the checked-in migrations. It contains no executable SQL from the archive. Generated columns are recomputed. The transactional work allocator is copied exactly. PostgreSQL sequences can advance outside MVCC, so a concurrent revision may leave a safe gap.

Commit the reader before streaming objects. Reuse verified LocalStorage reads and staged writes. Deduplicate by digest within each independent generation. Check the original marker and successful lease release, read back every dump and seal the manifest. Only the final same-volume rename from `.partial-v2-…` exposes the copy. A lost session fails capture. External deletions and raw SQL outside these protocols must be fenced by the operator.

Each `v2-UUID` contains one `*.copy` per allowed table, `media/`, `manifest.json` and `COMPLETE` (SHA-256 of the manifest). The manifest records UTC snapshot time, application package version, PostgreSQL version number, schema and migration hashes, active revision, sequence, database size estimate, storage UUID, row counts, byte lengths and SHA-256 inventory. A successful drill adds a separate dated `DRILLED` record bound to the seal. Listing validates metadata only. Verify reads all required payloads. A drill additionally exercises migrations, import and semantic checks. Hashes detect corruption. Only restore trusted archives from a controlled source.

## Portable generations

Use [Windows to Linux recovery](windows-to-linux.md) for a host move. New captures use v2. Both versions share one retention pool, ordered by snapshot time, for a single storage UUID. The newest valid drilled generation survives even when it is v1. Old timestamp-only drill markers are recognized for v1. Listing and verification never rewrite a generation. An explicit successful drill updates its private marker.

V2 serialization uses the same fixed technical order for capture and validation. Text components use PostgreSQL `COLLATE "C"` including both parts of the identity ledger. Numeric, enum and UUID components keep native order. Keys end in unique identifiers or constrained positions. Null Undo references sort first, other nulls last. Sessions use UTF-8, UTC, ISO dates, PostgreSQL interval output, hex bytea and extra_float_digits 3. Object references sort by hexadecimal digest. Neither visible ordering nor release IDs are normalized.

The manifest records PostgreSQL server number, server and database encodings, LC_COLLATE, LC_CTYPE, provider, ICU locale where applicable, database collation version when available and actual und-x-icu version. PostgreSQL 17, UTF-8, usable ICU folder comparison, known serialization and fingerprint algorithms and exact migration hashes are required. Provider and locale differences are diagnostic if target constraints and all checks pass. An outdated recorded database collation is a stop condition. No locale string from a backup is interpolated into SQL.

**Immutable catalog receipts.** New imports and rehearsal publications hash canonical row order with UTC revision timestamps. A matching portable digest takes precedence. For older receipts the same reader can also verify the original ordering in the source database. When the old digest differs, capture includes a permutation of canonical row numbers for each text-ordered relation and a separate canonical state digest. The destination checks that each permutation is complete and unique, reproduces the original digest from actual rows, and verifies the canonical digest independently. Only such restores need a private `ndv_recovery.legacy_order` table outside the application schema. It holds an ordering witness for the immutable receipt. Existing receipts and migration files remain unchanged. After a later publication the new active receipt uses canonical order. An old receipt already identical to the canonical digest needs no witness.

V1 has no locale metadata. Its dump must reproduce the original byte order on the destination. Verify the original first and drill on a compatible PostgreSQL 17 instance. If necessary create a separate v2 generation from that verified restoration. Never edit the old checksum or receipt to force a match.

## Capture

Use a private account and local disk, outside all repositories, served paths, synchronized folders, database files and media. One vault per storage identity. Do not mount it into API or web containers. No symlink components. Let create initialize the final directory under an existing private parent. POSIX requires owner-only access (0700, umask 077). Windows requires a protected ACL owned by the operator with no additional readers except SYSTEM and Administrators. Keep all ancestors protected against replacement. Never use a public temporary directory for permanent data.

Set `PGHOST`, `PGPORT`, `PGUSER`, `PGDATABASE` and `NDV_MEDIA_ROOT` for a synchronized source in the current shell. Use an operator with full read access and inject `PGPASSWORD` privately. The runtime role lacks access to private history. Disable shell tracing. Do not pass passwords in URLs, arguments or transcripts.

Windows PowerShell example with a disposable synchronized source on a dedicated cluster

```powershell
$env:PGHOST='127.0.0.1'
$env:PGPORT='55432'
$env:PGUSER='ndv_ci'
$env:PGDATABASE='ndv_test'
$env:PGPASSWORD=[Net.NetworkCredential]::new('',(Read-Host 'Operator password' -AsSecureString)).Password
$env:NDV_MEDIA_ROOT='D:\Private\source-media'
$env:NDV_BACKUP_ROOT='D:\Private\vault'
npm --prefix server run backup:create
if ($LASTEXITCODE) { throw 'Capture failed' }
npm --prefix server run backup:list
$id=Read-Host 'Generation ID'
npm --prefix server run backup:verify -- --id $id
```

Linux Bash example on the same type of source

```bash
umask 077
export PGHOST=127.0.0.1 PGPORT=55432 PGUSER=ndv_ci PGDATABASE=ndv_test
read -rsp 'Operator password ' PGPASSWORD && export PGPASSWORD
export NDV_MEDIA_ROOT=/srv/private/source-media NDV_BACKUP_ROOT=/srv/private/vault
npm --prefix server run backup:create
npm --prefix server run backup:list
read -r id
npm --prefix server run backup:verify -- --id "$id"
```

Stop on any error. Use `npm --silent --prefix server run backup:list -- --json` for automation. Every operational command supports `--json` after the npm separator. Check exit status and `result`. For a populated source use the maintenance environment in the recovery guide to drill the selected generation.

## Encryption and retention

Use [age](https://github.com/FiloSottile/age) with a separately verified public recipient. Keep two protected offline copies of the private identity away from the server. Use encrypted local volumes for plaintext staging. On Bash with GNU tar and pipefail, after verification and while rotation is paused, stream a single selected generation to a new offline file.

```bash
set -o pipefail
umask 077
tar -C "$NDV_BACKUP_ROOT" -cf - -- "$id" | age -r "$PUBLIC_RECIPIENT" -o "$offline/$id.tar.age"
```

Check the pipeline exit code. On Windows use a private encrypted scratch volume for a temporary tar file and `age -r $recipient -o $archive $tarFile` to avoid binary pipes in Windows PowerShell. Decrypt a test copy on a separate machine and drill before retiring any originals. Keep access records private. Exclude archives from Git, Pages, logs and CI artifacts.

Schedule daily create and verify, weekly drill and a monthly full host-loss rehearsal. Keep seven local generations plus the newest verified drilled survivor if older. Rotate four weekly and three monthly encrypted copies off-host separately. Ship daily for a one-day off-host objective. Alert on missed runs. Local budget at steady size S is up to 9S including one in progress, plus filesystem overhead, source, restore reserve and logs. At 6.424 MiB for the 13-work internal catalog at 4be01f2 this is about 58 MiB of payload. At 32.453 MiB it is 292 MiB. At 1,000 works with 1.5 MiB of unique files each, allow about 13.2 GiB for these nine copies alone. Reduce local count and increase offline rotation on small disks. Seven offline generations cost about 10.3 GiB in that example before extra daily transfers.

```bash
npm --prefix server run backup:prune -- --keep 7 --dry-run
# Review IDs, bytes and protected copy. Only after explicit approval:
npm --prefix server run backup:prune -- --keep 7 --confirm "$reviewed_plan_digest"
```

The digest confirms a specific plan and carries no authority outside this CLI. Default is dry run. The vault mutex serializes commands. Revalidation protects the newest good drilled generation, skips corrupt copies, refuses mixed storage identities and requires at least one survivor. Unexpected files stop retirement. A crash can leave `.retired-*` outside the usable set. Never automate confirmation or delete unknown leftovers.
