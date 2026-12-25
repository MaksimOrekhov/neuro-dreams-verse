# Docker acceptance and recovery

[Issue #49](https://github.com/MaksimOrekhov/neuro-dreams-verse/issues/49) · [PR #69](https://github.com/MaksimOrekhov/neuro-dreams-verse/pull/69) · [Windows setup](docker-windows.md) · [VPS gates](vps-readiness.md) · [Raw CSV](acceptance-benchmark.csv)

From a clean checkout with Node 22.22.0 and local Linux Docker run `node scripts/acceptance.mjs`. The driver fails on an unexpected response, a violated limit or a failed assertion. The [workflow](../../.github/workflows/acceptance.yml) runs the recovery journey automatically on relevant PRs. Manual dispatch adds the complete resource matrix and soak. The existing Compose, Windows gallery and backend integration workflows remain separate. No workflow deploys a backend.

## What runs

```mermaid
flowchart TB
  H[Node driver on host] -->|Compose exec, stop, restart, down| L
  subgraph L[Random project on internal network]
    subgraph A[Unprivileged lab container]
      B[Playwright] --> V[Vue on Vite loopback]
      V --> N[NestJS loopback]
      T[Synthetic operator] --> N
      T --> R[Temporary Private Review]
      B --> R
      N --> P[Loopback DB relay]
      T --> P
      N --> M[(State volume with verified WebP)]
      T --> M
    end
    P --> D[PostgreSQL 17]
    D --> G[(Database volume)]
  end
  T -->|sealed v2 and separate test proof| F[(Temporary external vault)]
  F -->|new project volumes, same project name| T
  S[Static Vite build] --> W[Pages artifact check without API]
```

There are no published lab ports, host bind mounts or production credentials. The [image allowlist](../../acceptance.Dockerfile.dockerignore) includes migration SQL and the synthetic sandbox schema. A random project name scopes all resources. The driver checks for collisions and removes the external test vault only if its ownership label matches. Treat this local vault as sensitive. The synthetic identities, old browser cookies and expected state used by assertions are outside the sealed backup in a separate probe file. The runtime password and original database name live on the source state volume only.

## Functional and failure evidence

- Start PostgreSQL on new storage, migrate a random fixture database, import the 13-work, six-collection internal catalog and sync its 39 WebP objects. Verify liveness and readiness. The static site still lists only four works in Steel, Flame and Sunlight. Historical WebP are still copied by Vite and may be addressed directly. Catalog visibility is not access control.
- Prepare and upload a synthetic edition, inspect actual Private Review in Chromium, confirm with the test operator and discard the first commit acknowledgement. Resend the operation, reject the competing approved draft with HTTP 409, refresh the running Vue page on focus and compare all catalog fields and content addresses against the input bytes. Discarding an ACK simulates loss at the consumer. It does not sever TCP mid-commit.
- Register two users in three browser contexts. Replay a save from a second device and compare receipts. Create a folder and bookmark, then compare both private libraries after faults. The separate real-browser scripts exercise guest import, login, logout, revoke-all, expiry, conflicts, two-tab Undo, offline journal and failed response replay.
- Check home, collections, filtered wallpaper search with oldest sorting, preview navigation, Clean, Lock and Home at a desktop viewport, and overflow at 320, 390, 768 and 1440 px. Decode JPG metadata for 9:16, 9:18, 9:19.5 and 9:20 and compare the original WebP hash. Repeat in new browser processes after restart and restore. The existing gallery suite independently exercises interactive controls, accessibility and screenshot baselines.
- Corrupt a populated IndexedDB snapshot and inject malformed HTTP JSON with Playwright, then reload against the good API. Move the lab media directory aside and require 503, then move one object aside and require 404. Restore each path in a finally block. Stop NestJS and restart it. Stop the PostgreSQL container, require live 200 and ready 503, then bring it back. Check the catalog, original and confirmed libraries after recovery. Inject zero free space in the existing backup preflight test without filling a disk.
- Restart both containers with a staged operation, re-open with a cold browser, validate old sessions, finish the operation and selectively withdraw it. Verify the previous edition and libraries. Seal and read back v2. Remove only the two source volumes and containers, keep the vault, recreate the stack and prove the prior runtime file, media path and fixture database are absent. Restore to a new database and directory. Require 401 for all three old sessions before new login, recheck downloads, replay the original publication receipt and publish again above the withdrawn ID. The drill discards the restored target after verification.

### Evidence and self-review

The [recovery log](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51835363319/job/160253479387) recorded **30.04 seconds** from the start of source teardown through creation of clean volumes, restore, verification, the next publication and drill cleanup. This excludes image builds and off-host transfer. All three phases reached their completion markers. A later supplemental WebKit check failed in that job. The Windows checkout was not used as a Docker mount. The [Windows-to-Linux restore](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51834133992/job/160249937368) exercises compatibility independently.

The [complete functional rerun](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51836370969/job/160256713747) passed, including the supplemental scripts, with **24.81 seconds** for the same recovery interval. On an internal bridge WebKit reported navigator.onLine false even before disconnection. Only in that initial state in the Docker lab, the test checks a real failed and then successful uncached live request after Playwright network changes and explicitly simulates the missing offline and online events. Native browser event behavior is checked independently in the standard backend job. No network connection to the public Internet is needed at runtime.

The review found three harness issues in addition to the memory pressure discussed below. The image allowlist initially missed `sandbox.sql`. An absent media object correctly returns 404 while an unavailable storage root returns 503. Closing the Docker CLI's stdin could detach a phase prematurely. The driver now uses noninteractive exec, disposable file acknowledgements, explicit completion markers and per-phase timeouts. The API, publication checks, schema, receipts, static catalog selection and visual references did not change.

Native Windows verification used an isolated PostgreSQL 17 cluster on loopback. Backend lint, format, TypeScript, unit tests (35), build, OpenAPI, integration (138) and backup tests (12) passed. Both npm audits reported zero vulnerabilities at the time checked. The [gallery verification](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51834134012/job/160249587288) passed 142 unit and 192 browser cases. The [separate backend job](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51834133992/job/160249554966) also checked 48 review recovery cases, 24 layout combinations, publication, real cookies and queue handling.

A [separate Windows run](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51836370852/job/160256713201) observed a transient zero title opacity in Chromium at 1366 px, with 191 other tests passing. The underlying cause is unconfirmed. Keep tracking this motion regression independently. No threshold, test or visual baseline in the gallery was changed.

The [Pages guard](../../scripts/acceptance-pages.mjs) validates the emitted file inventory, compares copied assets byte for byte, reconstructs the public receipts and rejects API paths, secret markers, synthetic publication markers and a build-time canary. Static assets contain a media URL prefix check for retry handling. The static gallery runs against a standalone build. Marker checks are defense in depth and cannot prove that arbitrary generated JavaScript is free of all possible secrets. Keep secrets out of the build environment.

## Resource evidence

The four Linux runs used [1×1](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51834134077/job/160249554573), [1×2](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51833609325/job/160247863643), [2×2](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51833609325/job/160247863593) and [2×4](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51833609325/job/160247863563) jobs. Units are vCPU and GiB. Measure each dataset once on a hosted Ubuntu 24.04 runner. The CSV identifies individual jobs from development revisions, including successful jobs alongside unrelated failures. No estimates are mixed into measured rows.

| Limit | Mean CPU % | Peak MiB | Node RSS MiB | Catalog p95 | Image p95 | Login p50 | Publish | Backup | Restore | Unique image p95 | 10k restore |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1x1 | 70 | 521 | 426 | 681 | 502 | 58 | 285 | 625 | 1937 | 1191 | 12503 |
| 1x2 | 66 | 544 | 411 | 430 | 370 | 35 | 225 | 402 | 1559 | 615 | 8048 |
| 2x2 | 103 | 604 | 448 | 190 | 152 | 22 | 147 | 396 | 1611 | 273 | 4280 |
| 2x4 | 102 | 624 | 468 | 196 | 160 | 26 | 125 | 485 | 1697 | 266 | 5349 |

All timings in this table are milliseconds, rounded. The first nine metrics cover the current catalog. Latencies are for 50 concurrent loops. The last two columns isolate the 24 textured originals and 10,000 aliased works. Across the four successful profiles, 11,400 measured requests completed with zero errors, timeouts or OOM kills.

| Limit | 10-client catalog p95 before / racing backup (ms) | Max sampled MiB across datasets | 10k DB start / end MiB |
|---|---:|---:|---:|
| 1x1 | 171 / 84 | 720 | 25.881 / 25.951 |
| 1x2 | 111 / 80 | 741 | 25.881 / 25.951 |
| 2x2 | 108 / 39 | 758 | 25.873 / 25.943 |
| 2x4 | 105 / 22 | 726 | 25.873 / 25.946 |

### Reading the CSV

- CPU quotas split 30% PostgreSQL and 70% lab. Memory splits 25% and 75% with a 384 MiB database floor. Memory plus swap equals the memory cap. The smallest profile caps V8 old space at 340 MiB. Check the actual cgroup v2 limits at runtime. See [Docker constraints](https://docs.docker.com/engine/containers/resource_constraints/).
- `cpu_pct` sums both usage counters over elapsed time, where 100 means one logical CPU. `peak_mib` is the maximum sampled sum of memory.current including cache. `anon_mib` tracks anonymous memory, `node_maxrss_mib` the workload process high-water mark including Nest and the client. Sample about once per second plus command overhead, every five seconds in the soak. Peaks between samples may be missed. The API, harness, relay, data generation, backup and restore run inside the quotas. Docker, browser automation, host OS and build costs are outside these pressure measurements.
- `internal` uses checked-in bytes. `100`, `1000` and `10000` are synthetic rows sharing small files. `unique` uses 24 deterministic 1440 × 2176 textured WebP downloads with shared small derivatives. Faster reads at 10k reflect different files and warm caching. They say little about initial catalog transfer time.
- Each loop alternates conditional catalog GET (304) and full WebP GET (200 with exact byte count), with a 15 s timeout per request. One client runs 20 rounds and 10, 25 and 50 clients run three rounds each. Record nearest-rank p50, p95 and p99 for successful catalog requests through completion and image TTFB through receipt of headers. Small samples make p99 close to the maximum. This is loopback pressure, without WAN, TLS or device paint time.
- `sql_calls` uses differences in pg_stat_statements for that fixture database minus the sampling query. Background and overlapping backup statements can count. A ten-client one-round burst starts concurrently with capture. It may finish before expensive copying. Its lower latency cannot establish a backup speedup or sustained throughput.
- Size, CPU, RSS, login, publication and backup metrics repeat per dataset. Do not sum those fields across levels. Database size comes from pg_database_size, media from unique logical file bytes. Compare synced baseline with final state after users, reads, backup and optional publication. Login uses five real requests after registration. Publication runs only for the internal baseline from prepare to commit, excluding producer generation. Restore times cover the isolated verified drill including fixture cleanup. Blank cells mean unavailable or outside that scenario.
- [Initial 1 GiB run](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51833111843/job/160246296000) ended at 10k with one OOM kill. [Second run](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51833609325/job/160247863766) streamed response bytes, bounded allocator arenas and removed a Node health process, but still recorded two kills and PostgreSQL recovery with a 256 MiB database cap. Reserving 384 MiB within the same total passed. These failures have no complete percentile series. Keep the 1 GiB profile as a regression stress test.

### Stability

[The 1 vCPU / 2 GiB stability job](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51832901628/job/160245636038) ran for 1,801.34 seconds. Ten clients requested the internal conditional catalog and downloaded originals in each burst, then waited five seconds. There were 7,040 requests, 4,928 sampled SQL calls and no HTTP errors, timeouts or OOM kills. The ending ETag matched. The highest batch catalog p95 was 202.4 ms. Mean aggregate CPU was 6.84%, sampled peak memory 610 MiB and workload peak RSS 513.78 MiB. This checks stability at modest duty cycle. Saturation and long-term leak freedom remain unverified.

This job ran on `c14c82f` before streaming responses, allocator tuning and the lightweight health probe. Its sibling publication measurements failed because the rehearsal SQL was missing. The soak does not publish. The later pressure matrix uses streaming. Re-run `node scripts/acceptance.mjs soak` to measure the current harness.
