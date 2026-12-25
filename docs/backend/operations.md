# Operating local recovery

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
| Restored Vue with Nest and synthetic publication | Chromium login, reload, Moonveil 0, Holly Archer 10001, Winter Watch 5, WebP and JPG, repeat commit and next work 10003 |

These tests close real connections and inject interruption at controlled boundaries. They do not simulate kernel power loss, fill a physical disk, deploy a second PostgreSQL major or transfer a real private archive.

## Measured baseline

[Raw trials and column medians](backup-benchmark.csv) were recorded on local Windows, Node 22.22 and PostgreSQL 17.12. All times below are seconds. Recovery includes separate verify, a second integrity preflight, migration, restore, validation and a fresh Nest catalog response with matching ETag.

| Works | Unique files | Payload MiB | Create | Verify | Restore | Of which validation | Point age | Recovery |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 9 | 27 | 3.303 | .471 | .023 | .995 | .028 | .448 | 1.025 |
| 100 | 1 | .149 | .114 | .011 | .578 | .018 | .096 | .587 |
| 1,000 | 1 | 1.311 | .218 | .011 | .792 | .066 | .156 | .804 |
| 10,000 | 1 | 13.165 | .600 | .019 | 2.293 | .404 | .582 | 2.313 |
| 24 | 25 | 32.453 | .943 | .050 | 1.253 | .050 | .921 | 1.305 |

Each scenario runs three times. The current catalog uses real public files. Scaling fixtures share one small WebP across references to isolate row growth. The separate textured fixture uses 24 unique deterministic 1440 × 2176 quality-82 downloads and one common image. The latter delivered 42.647 decimal MB/s median during verified object transfer. Do not extrapolate the shared-image throughput to a unique library.

Payload sums COPY and object bytes, excluding metadata and filesystem blocks. Cleanup lock time measures the shared hold during snapshot and media copy, excluding initial lock acquisition. Median was 431 ms on the current catalog and 874 ms on textured media. It delays exclusive cleanup. HTTP measurements are 20 sequential warm conditional catalog reads before capture and continuous sequential 304 reads during capture. Current p50/p95 changed from 6.920/11.035 to 7.520/13.294 ms. The CSV includes sample counts. CPU measures process user plus system time divided by wall time through drill teardown. 100% is one logical core. RSS covers the combined Node fixture, Nest and driver, excluding PostgreSQL and browser. Idle is sampled after warmup. Peak is cumulative process high-water including earlier trials and image generation.

Observed recovery point age (RPO proxy) assumes loss immediately when create returns and measures from the database snapshot start. Measured local RTO runs from that simulated loss through validated API availability. Independent column medians need not sum. Daily scheduling can lose up to a day plus job and transfer time when successful. Missed backups increase exposure. Provisioning, archive transfer, decryption, human review and routing add to host-loss RTO. There is no continuous WAL recovery.

**Planning estimate, no VPS measurement.** At 10,000 shared-image works the combined process measured 382 MiB idle and 502 MiB peak. The textured run reached 528 MiB and 113% CPU. A 1 GiB machine leaves roughly 496 MiB for PostgreSQL, OS, filesystem cache and other services at that peak. Keep one job at a time, avoid local builds and browser tests and drill elsewhere if memory is tight. Prefer 2 GiB for about 1.48 GiB remaining at that peak. Measure RSS, swapping, disk latency, free space and pool queues on the intended host before accepting either size. Budget disk from actual unique bytes and [retention](backup.md), independently of RAM.
