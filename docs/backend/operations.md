# Operating local recovery

For scheduled checks see [monitoring](monitoring.md), [alerting](alerting.md) and [the measured rehearsal](continuity-evidence.md). Use `npm --silent --prefix server run infrastructure:check -- --json` with the monitor environment for a fresh local check and incident processing. Use `monitoring:report` for the last sample without delivery. Schedule a separate `monitoring:observe` outside the VPS.

## Health and logs

Public `GET /health/live` indicates process liveness. `GET /health/ready` checks bootstrap, migration history, relation access and directory availability. Both keep details private. Run this **operator-only** command periodically and after maintenance with [source settings](backup.md).

```bash
npm --silent --prefix server run backup:diagnostics -- --json
```

Inspect `result` even on exit zero. Expect postgres, migrations and media true, missing zero, diskPressure false and dates for the mounted storage. A null indicator is unknown. A missing mount can hide generation dates. Use `backup:list` independently. The latest backup date describes a sealed manifest, not a recent full read. Track daily verify separately. Investigate backup age above 26 hours or drill age above eight days. Check the actual database mount and quotas with OS tools as well. Media and vault free space are in bytes. Pressure starts below 512 MiB or if the media volume is unavailable. Inventory counts recognized unreferenced objects, ignoring staging files. Concurrent writers can transiently change counts. Repeat at rest and investigate with [media verification](media-storage.md) before considering cleanup. No automatic orphan removal.

The probe reports PostgreSQL client count, capacity, current database runtime connections and its own operator pool. API stdout reports actual in-process pools (total, idle, waiting and limit). Investigate repeated queues or server use above 80% before increasing concurrency. Pool counters cost no SQL per request. The filesystem scan runs only on demand. HTTP request IDs match `X-Request-Id`. Match UTC, level, operation, status/code, duration in ms and error category. The API omits URLs, bodies and headers. Operator events inside the vault go to `operations.jsonl` plus one rotation at 1 MiB each. Early failures before ownership of the mutex appear only on the console. Compose limits API logs to three 5 MB files. On native systems use a bounded service journal or rotating stdout collector, for example 15 MiB per dedicated service journal. Keep PostgreSQL statement and parameter logging off for private workloads. Never forward raw driver exceptions, credentials, library content, prompts, generation metadata or private paths. No product telemetry.

| Symptom | Action |
| --- | --- |
| vault_busy | Check PID in .busy, host and any active writers. Only after proven shutdown quarantine the stale lock and inspect partial or retired generations. |
| unsafe_root, overlap, permissions | Check path ancestry, owner, ACL or 0700 and separation from Git, served files and source. |
| manifest_checksum, dump_checksum, media_checksum, missing | Quarantine. Try an earlier verified copy. Never regenerate a seal to suppress an error. |
| postgres_version, schema | Restore on PostgreSQL 17 at the matching checkout and migration bytes before any upgrade. |
| space | Check both physical devices, quota and temp space. Allocate a larger new target. |
| target, role, credential | Check dedicated maintenance database, unused media path and separate runtime secret. |
| binding, catalog, references, row_mismatch | Fence access. Check marker and catalog pair, locale, revision and historical files. |
| postgres, operation_failed, lease | Check reachability, authentication, statement timeouts and locks. Inspect quarantined resources and retry from scratch. |
| confirmation, mixed_storage, unexpected_file | Review inventory, separate lineages and repeat a drill and dry run. Never recursively clear the vault. |

## Disposable regression suite

Follow [database setup](database.md) or the separate [Compose example](disaster-recovery.md). Use only `127.0.0.1`, `ndv_test`, local admin credentials, an absolute private test media directory and the actual DB mount for `NDV_DB_VOLUME` when needed. Use Node 22.22 and a free loopback port 4198.

```bash
npm ci --prefix app --ignore-scripts
npm ci --prefix server --ignore-scripts
(cd app && npx playwright install chromium)
npm --prefix server run backup:test
npm --prefix server run backup:benchmark
```

In PowerShell use `Push-Location app`, `npx playwright install chromium` and `Pop-Location` instead of the subshell. No source import is necessary. The suite creates its own databases, roles and private trees. CI runs the tests with PostgreSQL 17 and Chromium, alongside existing regression suites. No backup artifacts are uploaded.

| Exercise | Expected and observed locally |
| --- | --- |
| Missing WebP, same-size byte replacement, truncated COPY, broken manifest | Verification refused |
| Incompatible PostgreSQL and schema in resealed test manifests, simulated zero free space | Preflight refused |
| Closing the database connection, throwing mid-capture | No listed partial generation |
| Closing connection mid-load, existing path or source DB as destination | No replacement, source still readable |
| Concurrent media sync, commit, withdrawal, library write and exclusive sweep | Consistent snapshot, deletion lease held |
| Restore twice, preserve identity and clone | Separate databases, validated rows, expected UUIDs |
| CLI JSON round trip and rotation | Fresh permanent target checked before writes, explicit confirmation, unknown file and drilled survivor protected |
| Source destroyed before restore | Two old cookies rejected, both accounts reauthenticated, ordered libraries, receipt replay and Undo checked via HTTP |
| Restored Vue with Nest and synthetic publication | Chromium login, reload, Moonveil 0, Holly Archer 10001, Winter Watch 5, WebP and JPG, repeat commit and allocator checked against all source and staged IDs |
| Current catalog and static visibility | Full ordered internal manifest, Steel edition, all historical identities and byte hashes restored. Public selection excludes the demos and Winter Watch. |
| Second publication and selective withdrawal | Both generations restored. The later edition remains visible, the withdrawn edition stays reserved and a third publication advances the allocator. |
| Sparse keys and shared bytes | Five nonconsecutive IDs, fifteen variant references, one physical WebP and a preserved high-water mark |

These tests close real connections and inject interruption at controlled boundaries. They do not simulate kernel power loss, fill a physical disk, deploy a second PostgreSQL major or transfer a real private archive.

## Catalog growth regression

On e469dca (PR #61 synchronized with main 4be01f2), `backup:test` passed six groups and failed three. The interrupted restore and racing publication expected nine works but read thirteen. CLI verification expected 27 objects but read 39. Those failures masked the later checks for ten rows and the obsolete Blue Finch allocation. Work 10002 already belonged to The Crystal Blade.

Fault injection uses generated files with fixed counts. The real-catalog tests separately derive expectations from `live`, published history, the original identity fixture, staged bytes and direct SHA-256 reads of the source variants. They compare ordered work and edition metadata, membership, physical objects, API projection, identity ledger and allocator. The isolated development API retains historical works. The static gallery applies the published-edition policy separately. At catalog revision 4be01f2 the two scopes contain 13 works across six releases and four works in one release respectively. The first sandbox allocation is 10006 for this revision only.

## Locale regression and compatibility

At 507fa47 on PostgreSQL 17.12 the default order in libc C was `R-2,R2,R_2,r-2,r10`. ICU en-US returned `R_2,r-2,R-2,r10,R2`. In one C to ICU transfer the releases COPY SHA-256 changed from `3ff8a17224630ee4f296ca94d881cd2c5fd7054a5025a896d839f1da93d1cb82` to `f491ba892e0697d39c29c5ea81c86c5a740dd5583ca15b5e6b5eedccecaee0a2`. Identity and bookmark dumps changed too. Both directions failed at catalog verification before the final COPY comparison. Separate direct fingerprint calls also reflected the session time zone. The transaction paths already used UTC. V2 reproduces the first releases digest on both providers.

| Exercise | Result |
| --- | --- |
| C to C | Exact match |
| C to ICU en-US, ICU en-US to C | Successful independent restores and second-generation restores |
| ICU en-US to ICU sv-SE | Verified, including Unicode folder labels and repeated import and sync |
| Old ICU receipt captured to v2 and restored on C | Original receipt preserved and verified, next capture restored on sv-SE |
| V1 matching or different order | Original ICU accepted, incompatible C refused, mixed rotation retains the drilled v1 |
| Changed receipt, changed canonical fingerprint, incompatible encoding | Rejected even after recomputing the test archive seal |
| Owner-scoped Garden and GARDEN conflict | Real target ICU expression rejected the injected duplicate before media transfer |

Reproduce with `backup:test`. The collision uses a deliberately edited synthetic dump. These tests do not imply that different installed ICU versions necessarily collide. ICU en-US is the English US locale here. It does not require the operating system to install libc en_US. The independent GitHub jobs transfer only an in-memory generated five-work fixture with one synthetic WebP and zero users from Windows PostgreSQL to Linux PostgreSQL. No vault upload or retained archive is needed. See [migration steps](windows-to-linux.md).

## Measured baseline

[Raw trials and column medians](backup-benchmark.csv) were recorded on local Windows, Node 22.22 and PostgreSQL 17.12. Recovery includes separate verify, a second integrity preflight, migration, restore, validation and a fresh Nest catalog response with matching ETag.

### Current internal catalog and scaling runs

The CSV labels the Git revision of the catalog inputs separately from the format and scenario. The internal scenario counts the manifest supplied to the importer. Scaling scenarios use the frozen historical template so a new release cannot silently change the sample image. Fifteen trials at 4be01f2 produced these v2 medians.

| Scenario | Works | Objects | Payload MiB | Create s | Verify s | Restore s | Cleanup hold ms | Peak RSS MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| internal | 13 | 39 | 6.424 | 0.865 | 0.049 | 1.412 | 814.355 | 271.773 |
| shared | 100 | 1 | 0.149 | 0.169 | 0.018 | 0.838 | 126.101 | 271.773 |
| shared | 1000 | 1 | 1.311 | 0.265 | 0.013 | 1.076 | 213.067 | 271.773 |
| shared | 10000 | 1 | 13.165 | 0.833 | 0.025 | 3.021 | 776.338 | 543.301 |
| textured | 24 | 25 | 32.453 | 1.053 | 0.054 | 1.325 | 988.707 | 576.402 |

Internal recovery point age was 0.839 s and local recovery took 1.453 s. The current snapshot includes all 39 WebPs. No real account data is used.

### Historical catalog at 1756eac

Thirty trials compare v1 (507fa47) and portable v2 in separate runs. Each cell below shows the two medians in that order. The shared workloads have no accounts or folders, so they exclude the additional nonempty folder preflight. Backup payload sizes were unchanged.

| Works | Create s | Verify s | Restore s | Cleanup hold ms | Peak RSS MiB |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 9 | 0.576 / 0.618 | 0.027 / 0.032 | 1.05 / 1.095 | 530.618 / 567.982 | 267.398 / 276.273 |
| 100 | 0.115 / 0.136 | 0.011 / 0.012 | 0.662 / 0.792 | 82.307 / 98.733 | 271.992 / 276.273 |
| 1000 | 0.224 / 0.225 | 0.012 / 0.014 | 0.887 / 0.923 | 184.49 / 184.757 | 271.992 / 276.273 |
| 10000 | 0.712 / 0.729 | 0.021 / 0.019 | 2.705 / 2.635 | 662.43 / 675.971 | 547.676 / 537.961 |
| 24 | 1.668 / 1.047 | 0.065 / 0.047 | 1.866 / 1.208 | 1597.582 / 975.421 | 575.391 / 562.047 |

For the historical nine-work catalog (27 objects, 3.303 MiB) v2 point age was 0.593 s and local recovery 1.129 s. Load, disk caches and CPU scheduling varied between runs. In particular the 24-image baseline already had much slower idle HTTP responses. The observed drop in transfer time cannot be attributed to the change in sorting alone.

### Measurement method

Each scenario runs three times. The current catalog uses real public files. Scaling fixtures share one small WebP across references to isolate row growth. The separate textured fixture uses 24 unique deterministic 1440 × 2176 quality-82 downloads and one common image. The latter delivered 37.925 decimal MB/s median during verified object transfer. Do not extrapolate the shared-image throughput to a unique library.

Payload sums COPY and object bytes, excluding metadata and filesystem blocks. Cleanup lock time measures the shared hold during snapshot and media copy, excluding initial lock acquisition. Median was 814 ms on the current catalog and 989 ms on textured media. It delays exclusive cleanup. HTTP measurements are 20 sequential warm conditional catalog reads before capture and continuous sequential 304 reads during capture. Current p50/p95 changed from 13.268/15.207 to 15.647/20.342 ms. The CSV includes sample counts. CPU measures process user plus system time divided by wall time through drill teardown. 100% is one logical core. RSS covers the combined Node fixture, Nest and driver, excluding PostgreSQL and browser. Idle is sampled after warmup. Peak is cumulative process high-water including earlier trials and image generation.

Observed recovery point age (RPO proxy) assumes loss immediately when create returns and measures from the database snapshot start. Measured local RTO runs from that simulated loss through validated API availability. Independent column medians need not sum. Daily scheduling can lose up to a day plus job and transfer time when successful. Missed backups increase exposure. Provisioning, archive transfer, decryption, human review and routing add to host-loss RTO. There is no continuous WAL recovery.

**Planning estimate, no VPS measurement.** At 10,000 shared-image works the combined process measured 424 MiB idle and 543 MiB peak. The textured run reached 576 MiB and 82% CPU. A 1 GiB machine leaves roughly 448 MiB for PostgreSQL, OS, filesystem cache and other services at that peak. Keep one job at a time, avoid local builds and browser tests and drill elsewhere if memory is tight. Prefer 2 GiB for about 1.44 GiB remaining at that peak. Measure RSS, swapping, disk latency, free space and pool queues on the intended host before accepting either size. Budget disk from actual unique bytes and [retention](backup.md), independently of RAM.
