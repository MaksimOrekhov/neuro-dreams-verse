# Move a Windows generation to a Linux VPS

Use a private PostgreSQL 17 maintenance cluster with UTF-8, ICU and a dedicated encrypted filesystem. Keep source and target fenced from each other. Use the same Git revision, LF migrations and both lockfiles. The supported restore target is a new generated database on the local cluster. Run commands on the destination host over a private administrative session.

## 1. Windows source

Follow [capture setup](backup.md) for the operator environment and private vault. Pause writers for a final cutover snapshot. Keep the original database, media and old backups intact.

```powershell
npm --prefix server run backup:create
if ($LASTEXITCODE) { throw 'Capture failed' }
npm --prefix server run backup:list
$id=Read-Host 'New v2 generation ID'
npm --prefix server run backup:verify -- --id $id
if ($LASTEXITCODE) { throw 'Integrity check failed' }
tar -C $env:NDV_BACKUP_ROOT -cf $tarFile -- $id
if ($LASTEXITCODE) { throw 'Archive failed' }
age -r $recipient -o $archive $tarFile
if ($LASTEXITCODE) { throw 'Encryption failed' }
Get-FileHash -Algorithm SHA256 $archive
```

Use unused paths on encrypted private scratch for `$tarFile` and `$archive`, and a verified public recipient. Transfer only the encrypted file over authenticated SSH or offline media. Compare its SHA-256 through a separate trusted channel. Keep the age identity offline and separate. For a v1-only loss, first use the matching environment procedure in [recovery](disaster-recovery.md). A failed legacy comparison requires another compatible host or generation.

## 2. Linux destination

Use [clean host setup](disaster-recovery.md) including the maintenance credentials, disk checks and reserved distinct paths. Set `NDV_BACKUP_ROOT` to a fresh absolute private path outside Git. Set `archive`, `identity_file` and `scratch` to protected local paths. Inspect the decrypted inventory before extraction. Stop for unexpected files, special entries, links, absolute paths or traversal.

```bash
set -euo pipefail
umask 077
sha256sum "$archive"
age -d -i "$identity_file" -o "$scratch/recovery.tar" "$archive"
tar -tvf "$scratch/recovery.tar"
```

After confirming the inventory and generation ID

```bash
mkdir -m 700 "$NDV_BACKUP_ROOT"
tar --no-same-owner --no-same-permissions -xf "$scratch/recovery.tar" -C "$NDV_BACKUP_ROOT" -- "$id"
export PGDATABASE=ndv_test
npm --prefix server run backup:list
npm --prefix server run backup:verify -- --id "$id"
npm --prefix server run backup:drill -- --id "$id"
```

Compare source metadata with the drill's destination. Continue with the Linux `backup:restore` and `backup:check` commands in [disaster recovery](disaster-recovery.md) before allowing clients. Preserve the generated database name, restricted runtime role and storage pair. For a move use a fresh storage identity. Start a new vault and drill a new generation.

| Result | Operator decision |
| --- | --- |
| exact | Matching recorded environment. Continue after all row and object checks. |
| locale_difference_validated | Compare the diagnostics. The isolated target accepted the data, including actual ICU folder uniqueness, and reproduced both fingerprints and ordered dumps. |
| legacy_unrecorded | V1 had no locale metadata. A successful drill proves this dataset on this target only. Recapture as v2. |
| encoding, postgres_version, folder_icu_missing, collation_stale | Provision a compatible fresh target. Do not refresh a version marker blindly. |
| folder_collision, unique_conflict, constraint_conflict | Stop and quarantine. Preserve all original names. Test a compatible ICU build before considering any owner-approved reconciliation. |
| legacy_locale_or_catalog, legacy_locale_or_rows, fingerprint, catalog | Check source environment, migration bytes and integrity. Never patch a receipt or reseal an archive. |

## 3. Acceptance and rollback

Compare revision, release order, case-sensitive URLs, variant bytes, account sessions, bookmarks and folder ranks privately. Test a known account only after the pre-write check. Repeat backup and restore on the new host. Route traffic only with operator approval. If any check fails before new writes, keep the target isolated and resume the verified original pair after session revocation. After new writes, freeze both and preserve both snapshots for reconciliation. If the original is gone, recover an earlier verified copy to another fresh target. Never restore over either side.
