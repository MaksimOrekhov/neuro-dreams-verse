# NDV-027 · PostgreSQL 17 catalog

The browser still reads the static manifest. Migrations create infrastructure and an empty catalog. The compatibility suite exercises public fixtures only inside throwaway databases.

```mermaid
erDiagram
  catalog_revisions ||--o| catalog_imports : records
  themes ||--o{ works : classifies
  themes ||--o{ releases : groups
  releases ||--|{ release_members : orders
  works ||--o{ release_members : participates
  release_members ||--o| releases : covers
  release_members ||--o| home_featured : pins
  releases ||--o| home_collections : promotes
  releases ||--o{ release_swatches : colors
  works ||--o{ work_tags : labels
  works ||--o{ work_palette : tones
  works ||--o{ asset_versions : versions
  catalog_imports ||--o{ published_media : certifies
  asset_versions ||--o| published_media : selects
  media_files ||--o{ asset_versions : supplies
  catalog_identities {
    text kind PK
    text public_id PK
    text slug
    int release_number UK "required for releases only"
  }
  catalog_identities ||..o| works : reserves
  catalog_identities ||..o| releases : reserves
  work_allocator ||..o{ works : allocates
```

Dotted relations describe trigger logic. Infrastructure markers remain independent.

| Table | Contract |
|---|---|
| themes | Stable dictionary key shared by works and releases |
| works | Public numeric ID, slug, title, alt, publication date, tint, light, hair, optional character reference and two X/Y pairs in integer percent. Rebuild each focus as X% Y% without floating point conversion |
| releases | One independently numbered edition per visible collection, with case-sensitive text ID, separate URL slug, title, description, date, theme and cover. The theme already groups editions |
| release_members | Unique release/work pair and zero-based rank within a release. Composite foreign keys share the same theme |
| work_tags, work_palette | Ordered strings per work, unique by value within a work |
| release_swatches | Ordered hex colors per edition |
| media_files | One WebP object per SHA-256 with positive dimensions, byte count and relative object key. Strip the manifest ./ prefix and restore it on output |
| asset_versions | Immutable work, role (thumb, preview, download), positive version and reference to a file. Several aliases or works can reference identical bytes |
| home_featured, home_collections | Ordered membership pins and release placements |
| catalog_revisions | Publication counter with timestamp, latestCount and at most one active row. A cache marker, not a historical snapshot |
| catalog_imports | Immutable import receipt, source order, digest, database fingerprint and verification status. See [the CLI guide](catalog-import.md) |
| catalog_identities | Permanent ID and slug reservations per kind, plus a unique release number for every edition, including after retirement |
| work_allocator | Singleton transactional high-water counter |
| ndv_bootstrap, ndv_migrations | Original infrastructure version 1 and ordered SHA-256 history of the SQL files |

## Integrity and ownership

PostgreSQL rejects changes to public IDs and slugs. Titles are independent. Work IDs span 0 through the JS safe integer maximum. Explicit inserts advance a locked allocator row, so after Holly Archer 10001, omitting id yields 10002. Rollback also rolls back the counter and reservations. Serialize bulk writes in a consistent order and retry the whole transaction on a deadlock. The single allocator favors low write volume. Release numbers are distinct from URL keys. Keep a case-sensitive database collation for legacy IDs.

Create a release and its members in one transaction. The cover FK is checked at commit. Remove featured pins before removing members, change the cover in the same transaction if needed. Release deletion cascades to its membership, swatches and home collection slot. Shared works survive. Membership and versions block work deletion. Unreferenced works lose their tags and palette on deletion. Published files and versions cannot be overwritten. Append a version for replacements, retain all referenced files and only remove orphan file rows. Owners must never truncate identity history.

A future writer must validate vocabulary, contiguous order, completeness of variants and palettes, actual bytes against the digest and dimensions, and object availability. Lock the work before choosing the next version. In the same transaction validate the complete manifest, deactivate the previous revision and insert one active revision. The partial unique index prevents two active rows. Empty initial state is legal. Use a consistent read snapshot for multi-query exports. No publication service or game tables are included.

## Replaying rows and recovering history

Use READ COMMITTED and explicit work IDs, release IDs, slugs and edition numbers for replay. Insert the complete works or releases row. A byte-for-value match of all stored columns against the active row skips the insert (zero affected rows, no RETURNING row, no allocator advance). A changed field, another slug for that ID, another ID for that slug, an occupied number or a retired identity raises 23505 even with ON CONFLICT DO NOTHING. Never catch and discard that error. Roll back, compare the source, then make an explicit editorial decision. UPDATE cannot change ID, slug or release number (23514).

This contract covers the parent row only. A future importer must compare the ordered children, featured placements, files and versions separately inside the transaction. New rows may omit a work ID or edition number for allocation. The latter uses one above the maximum reserved number, including retired editions. The immutable ledger keeps enough information for a separately authorized future restoration of the original tuple. No restoration bypass exists today.

Statement triggers acquire transaction lock 25002 before writes to either parent table. Use the same lock **before** locking children or reading for update in multi-table writers. Keep transactions short. This deliberately serializes rare catalog edits. Readers remain independent. Retry the whole unit of work on 40P01 or 40001, never an individual failed statement. Do not mix migration lock 25001 with application writes.

A pre-0002 tombstone has no number. On missing history migration rolls back. Back up the DB and test on a restored copy first. Use git log --all -- app/src/content and git show REV:app/src/content/published.json plus the matching historical demo manifest and publication records. Match exact case-sensitive IDs and slugs, check numbers against all editions and require an unambiguous original tuple. As owner only, prepare a staging table in the target database:

```sql
CREATE TABLE public.ndv_legacy_numbers (
  id text PRIMARY KEY, slug text UNIQUE NOT NULL, number integer UNIQUE NOT NULL CHECK (number > 0)
);
```

Load only reviewed missing tuples via bound parameters. Never guess, renumber or delete a reservation. Retry migration, compare the ledger against Git and archive the staging data privately. An unmatched tuple or duplicate number blocks upgrade. A number already changed before 0002 cannot be inferred from active rows alone. Reconcile such edits from Git before upgrading. No migration mutates old SQL files.

## Migration lifecycle

From server/ with Node 22.22+ run npm ci --ignore-scripts. Edit src/db/schema.ts and run npm run db:generate -- --name=change. For manual SQL such as triggers or deferred constraints use npm run db:generate -- --custom --name=change. Review SQL, snapshots and journal together. Preserve manual invariants when regenerating. Commit all three, keep SQL LF and never edit applied migrations. No schema push.

npm run migrate uses the Drizzle journal and executes pending SQL through Drizzle on one PostgreSQL connection. 0000_catalog creates relations and indexes. 0001_invariants establishes deferred cover validation, allocation and immutability. 0002_identity_order preserves the first two hashes, backfills edition numbers, replaces the insert guard, restricts routine access and rebuilds the two work date indexes. 0003_catalog_import adds receipts and an optional public URL key for shared asset bytes. 0004_published_media adds the [verified delivery set](media-storage.md) with a composite asset foreign key and an import revision. 0005_media_binding records the verified storage instance and publication revision. Existing sets stay unbound until verified by media:sync --apply. 0006_catalog_publication adds the [public snapshot and transactional invalidation triggers](catalog-api.md). Repeat verified apply even for an already bound set. Only the CLI writes these projections. Run during a quiet period because transactional DDL holds locks through commit. A transaction-scoped advisory lock (25001) serializes startup, including bootstrap and grants. History must match an exact prefix before upgrade. Readiness requires the complete history, bootstrap 1, readable works/releases and accessible media. This detects version mismatch, not arbitrary manual DDL drift.

Use a dedicated local cluster. Only the migration process uses the cluster administrator to provision the database-specific runtime login. The API gets SELECT on public catalog and readiness tables, with no DDL, TEMP or catalog writes. The migrator rejects foreign or privileged role collisions, memberships and ownership. [Access policy](../../server/src/db/access.ts) groups readable tables by module. [Viewer identity](identity.md) adds explicit column grants and session deletion in migration run 8. [Library](library.md) adds scoped column grants in migration run 9 with independent denial tests. Each start resets direct grants on managed relations, schema and database without CASCADE, then checks effective rights including column grants, grant options, sequences and routines. Only initial provisioning revokes default PUBLIC TEMP on this dedicated database. Migration 0002 revokes PUBLIC execution of the three internal trigger functions. Other unexpected PUBLIC or custom schema grants abort startup. An owner must inspect and resolve the source before retrying. Built-in PostgreSQL relations and routines are outside the application policy. The check runs at migration time, so restrict ongoing ACL administration. Changing an environment variable does not rotate existing credentials. Rotate the login separately with psql's password prompt and update the private environment together. Keep statement logging off for credential provisioning.

Before upgrading, stop writers, take a pg_dump -Fc backup and preserve media and credentials privately. Test restoration in a separate database. A cancellation or failed readiness check rolls back pending DDL, grants and journal rows. Fix the cause and rerun. On history drift stop, recover matching Git files and investigate before retrying. After a committed incompatible change use a reviewed forward repair or restore the paired database and media backup in a separate cluster with matching code and roles. Never rewrite hashes, push schema or discard existing volumes.

## Windows without Docker

Install or run native PostgreSQL 17 on loopback. Create a dedicated empty ndv database with a local administrator. Use a fresh PowerShell session from the repository root. Supply distinct random hex secrets of 32 bytes each through a private environment or password manager.

```powershell
$env:PGHOST='127.0.0.1'
$env:PGPORT='5432'
$env:PGDATABASE='ndv'
$env:PGUSER='postgres'
$env:PGPASSWORD=[Net.NetworkCredential]::new('',(Read-Host 'Owner password' -AsSecureString)).Password
$env:NDV_RUNTIME_PASSWORD=[Net.NetworkCredential]::new('',(Read-Host 'Runtime password' -AsSecureString)).Password
$env:NDV_MEDIA_ROOT=(New-Item -ItemType Directory -Force .local/media).FullName
Set-Location server
npm ci --ignore-scripts
if ($LASTEXITCODE) { throw 'Install failed' }
npm run migrate
if ($LASTEXITCODE) { throw 'Migration failed' }
$env:PGUSER='ndv_runtime'
$env:PGPASSWORD=$env:NDV_RUNTIME_PASSWORD
Remove-Item Env:NDV_RUNTIME_PASSWORD
npm run dev
```

Check http://127.0.0.1:3000/health/ready. Close the terminal after stopping. See [Compose and frontend instructions](README.md) for the UI proxy and existing volume upgrade. Docker Desktop is only required for the Windows Compose rehearsal.

Install the app lockfile with npm ci --prefix app --ignore-scripts from the repository root for the public asset checks. For tests use a separate disposable loopback cluster and database ndv_test. Repeat the setup with PGDATABASE=ndv_test through npm run migrate, retain administrator variables and run npm run check then npm run db:benchmark. Fixture tests create and drop random databases and runtime roles. The DDL cancellation fixture uses a PostgreSQL event trigger requiring a local superuser. Never run this suite with production credentials.

## Reads and measurements

```sql
SELECT * FROM works WHERE slug = 'holly-archer';
SELECT * FROM releases WHERE slug = 'winter-watch';
SELECT w.* FROM release_members m JOIN works w ON w.id = m.work_id
WHERE m.release_id = $1 ORDER BY m.position;
SELECT release_id FROM release_members WHERE work_id = $1;
SELECT id FROM works WHERE theme = $1
ORDER BY published_at DESC NULLS LAST, id ASC NULLS LAST LIMIT 20;
SELECT * FROM releases ORDER BY published_at DESC NULLS LAST, number ASC NULLS LAST;
SELECT DISTINCT ON (role) * FROM asset_versions
WHERE work_id = $1 ORDER BY role, version DESC;
SELECT * FROM catalog_revisions WHERE active;
```

Latest on Home uses ascending numeric ID for equal dates, matching buildCatalog. Editions use ascending number. Vue's separate Newest catalog filter reverses both date and ID, Oldest sorts both ascending. Release filtering preserves membership order on ties. Personal filtering follows the saved order or its reverse. Name sorting uses stable English localeCompare. Similarity sorts by score then ascending ID. These client modes remain independent.

Windows x64, native PostgreSQL 17.12. EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON), median execution time of five warm runs after one warm-up, milliseconds excluding planning and network. Synthetic four-theme catalogs with 25 works per release and one revision per work. Exact projections and inputs in [benchmark.mjs](../../server/scripts/benchmark.mjs).

| Lookup | 1,000 | 10,000 | Access rationale |
|---|---:|---:|---|
| Work slug | 0.008 | 0.008 | unique slug |
| Release slug | 0.008 | 0.008 | sequential for 40 rows, unique index for 400 |
| Ordered member titles | 0.093 | 0.044 | member_rank limits the join, planner sorts small result |
| Reverse membership | 0.010 | 0.008 | members_work covers work → releases |
| Latest 20 | 0.013 | 0.015 | works_latest, explicit NULLS LAST matches Drizzle |
| Latest 20 by theme | 0.015 | 0.018 | works_theme_latest equality prefix |
| Hair and light | 0.019 | 0.119 | works_traits bitmap scan |
| Active revision | 0.006 | 0.006 | active_revision partial unique index |

To isolate the index effect, db:benchmark temporarily reconstructs the old descending-ID indexes in a disposable transaction, runs the same corrected queries and rolls back before measuring current indexes. At 1k / 10k the old plans required Incremental Sort at 0.019 / 0.023 ms for Latest and 0.023 / 0.022 ms by theme. Both new plans avoid that sort. Small timings fluctuate.

The release theme/date index serves edition browsing. file_usage supports reverse references and safe removal. PKs cover ID and version reads. Other unique indexes enforce domain constraints. Recheck selectivity with representative data before adding more.

| Bytes | 1,000 | 10,000 |
|---|---:|---:|
| Database including system catalogs | 10,024,627 | 17,170,959 |
| Public tables including indexes | 1,572,864 | 8,863,744 |
| One PostgreSQL backend, Windows private bytes | 10,489,856 | 11,796,480 |

shared_buffers was configured at 128 MiB. Private bytes are a point sample of one connection, not total resident RAM. Excludes media, Docker, the API and WAL from sizing estimates. Synthetic data omits optional arrays and asset payloads. These are local observations, not latency guarantees.
