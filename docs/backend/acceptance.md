# Docker acceptance and recovery

[Issue #49](https://github.com/MaksimOrekhov/neuro-dreams-verse/issues/49) · [PR #69](https://github.com/MaksimOrekhov/neuro-dreams-verse/pull/69) · [Windows setup](docker-windows.md) · [VPS gates](vps-readiness.md) · [Raw CSV](acceptance-benchmark.csv)

From a clean checkout with Node 22.22.0 and local Linux Docker run `node scripts/acceptance.mjs`. The driver fails on an unexpected response, a violated limit or a failed assertion. The [workflow](../../.github/workflows/acceptance.yml) runs the recovery journey automatically on relevant PRs. Manual dispatch adds the complete resource matrix and both stability tests. The existing Compose, Windows gallery and backend integration workflows remain separate. No workflow deploys a backend.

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
  C[Separate HTTP generator in pressure runs] -->|shared loopback| N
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
- Restart both containers with a staged operation, re-open with a cold browser, validate old sessions, finish the operation and selectively withdraw it. Verify the previous edition and libraries. Seal and read back v2. Remove only the two source volumes and containers, keep the vault, recreate the stack and prove the prior runtime file, media path and fixture database are absent. Restore to a new database and directory. Require 401 for all three old sessions before new login, recheck downloads, replay the original publication receipt and publish again above the withdrawn ID. Withdraw the newly published edition and compare the prior catalog and both libraries again. The drill discards the restored target after verification.

## Independent review follow-up

[Executable revision](https://github.com/MaksimOrekhov/neuro-dreams-verse/commit/49f7a1738a26189ce32eb9fea86109a0c8c3046f) · [Full six-job run](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51840629155) · [Clean-volume journey and browser faults](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51840636306/job/160270344385) · [Interactive results](acceptance-report.html)

### Before and after

1. **Docker targeting.** At `e048289` a mock supplied a local Unix `DOCKER_HOST` and an SSH `DOCKER_CONTEXT`. The guard inspected the host string, then invoked info, ps, volume ls and volume create under the remote context. The mock stopped at creation. No remote connection was attempted. [Docker context precedence](https://docs.docker.com/reference/cli/docker/) explains the mismatch. The current driver resolves context metadata locally, accepts a narrow set of socket and pipe names, pins the endpoint, verifies the engine ID before each command and forces the [built-in builder](https://docs.docker.com/build/builders/). It refuses unknown targets and checks ownership before removal. All 15 mock tests passed. A separate mocked SIGTERM during build changed context and still cleaned only its own resources. Hard kills, an unavailable or replaced daemon, and untrusted local socket forwarding remain outside this guarantee. See [Windows and Linux preflight](docker-windows.md).
2. **Catalog visibility.** The previous assertion verified a broken response body and an eventual reload. It would have passed even with an empty screen between those steps. The new tests assert saved-version or fallback text, visible content, enabled Retry, stable good cache, no page exceptions, exact collection count and unique titles. They inject invalid JSON with a valid ETag, a structurally invalid body, 500, 503, a real client deadline and a late old revision after a newer response. A populated cache is damaged both with and without a working API. Retry repairs a missing thumbnail. Open collection and preview state, history, saved work, folder, pending operation identity and subsequent delivery are checked. Faults use Playwright routes against a real loopback stack. Each browser completed the sequence with 19 catalog requests and a quiet final observation window on Windows and Linux. No additional application fault was reproduced in these catalog states.
3. **Load methodology.** The old stability job preceded memory changes. Its conditional-only read loop never timed a full catalog transfer and the backup burst could end early. The new run uses one code revision and a separate generator. [The expanded 1 GiB test](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51839908238/job/160268043806) exposed one OOM kill at 10k. Encoding a string per outstanding HTTP 200 could retain many payload copies. Nest now shares one UTF-8 Buffer per cached representation. A new PostgreSQL regression checks buffer reuse, exact bytes and validator stability across 50 concurrent reads plus a 304. [The repeat](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51840636306/job/160270344642) passed at the same cap with 740 MiB aggregate sampled peak at 10k. This is consistent with the allocation hypothesis. Cgroup counters alone do not identify a single allocation site.

### Recovery, isolation and remaining issues

The recovery interval was **26.05 seconds**, up 0.99 seconds (3.95%) from [25.06](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51837194820/job/160259350019). It includes teardown, fresh volumes, v2 verification and recovery, rejection of all three old session cookies, fresh sign-in, library checks, downloads and the next publication. It now includes withdrawal of that new edition and revalidation of the original projection. These are individual timings with different work and no WAN transfer. The earlier rehearsal remains documented at [the baseline](https://github.com/MaksimOrekhov/neuro-dreams-verse/blob/e048289879668db2f8d11153b5e369d19eefadac/docs/backend/acceptance.md).

Native Windows checks used a separate PostgreSQL 17 cluster on loopback. Backend lint, format, TypeScript, unit tests (35), build, OpenAPI and integration (139) passed. Docker Desktop was unavailable on the PC. All actual Compose measurements used Linux CI. In an internal Docker network WebKit may initially report offline. The account harness verifies the network transition by request and simulates missing browser events only for this initial state. The independent backend workflow uses native events.

[The earlier Chromium trace](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51836370852/job/160256713201) recorded four titles and zero shift but a minimum summed opacity of zero at 1366 px. The evaluation lasted 2,344 ms and captured frames had gaps up to 297 ms. Both entering and leaving titles use zero opacity at one endpoint of a 300 ms transition. Delayed frame scheduling or a transition interrupted before the incoming span starts are plausible. Screencast timing cannot prove a missed paint. Fifteen local runs of the unchanged test passed with two Chromium workers. No timeout, visual reference or threshold changed. Capture per-frame transition classes and animation progress if it recurs.

The [Pages guard](../../scripts/acceptance-pages.mjs) compares asset bytes and public receipts, checks file inventory and rejects API, private and synthetic markers. A canary tests build-time leakage. Log checks look for credential assignments, cookies, database URLs and bearer tokens. Neither marker scan can exclude arbitrary encoded secrets. Do not retain runtime environments or the test vault.

## Workload and audit trail

Run `node scripts/acceptance.mjs` for all phases, `functional` for recovery, `check` for the five-dataset single-pass 1×1 gate, `1x1`, `1x2`, `2x2` or `2x4` for three complete passes, and `soak` or `soak2` for the two 30-minute trials. A relevant PR runs the gate and functional job. Manual dispatch runs the full matrix plus journey. Executable changes on this review branch trigger the six measurement jobs separately. The measurement timeout is 110 minutes per job. Save the `MEASURE37` and `INTERVAL37` records from the job logs with the commit and job URL.

- [Raw HTTP rows](acceptance-benchmark.csv) and [resource samples](acceptance-runs.csv) contain the commit, job link, profile, dataset and repetition. [HTTP ranges](acceptance-ranges.csv) and [resource ranges](acceptance-resources.csv) give min, median and max across repeats 1–3. [Soak intervals](acceptance-soak.csv) report separate minute windows. [Archived original measurements](acceptance-benchmark-v1.csv) retain the original fields and add provenance.
- Each fresh fixture uses actual synchronized counts and logical media bytes. `internal` comes from the current source catalog. `100`, `1000` and `10000` share a small WebP. `unique` and `unique100` have 24 or 100 synthetic textured full-size downloads with shared small derivatives. The load driver has its own 768 MiB cgroup and shares only the lab network namespace. The server budget includes PostgreSQL, NestJS, relay, fixture creation, operator and instrumentation. The host, browser, separate HTTP client and image builds are excluded.
- Memory is split 25% database and 75% lab with a 384 MiB database floor. The smallest V8 old-space cap is 340 MiB. CPU shares are 30% and 70%. The sampler verifies both cgroup v2 memory and CPU quotas. `memory.current` includes cache. Sample roughly every second in pressure tests or every five seconds in stability runs plus command overhead. Minute samples use the most recent cgroup observation. Peaks may be missed. CPU is summed usage time divided by wall time, so one busy CPU is 100%. The PostgreSQL field covers its container. RSS, used heap, descriptors and event-loop p99 refer to the workload Node process. DB connections include the measuring client.
- For each concurrency, each reader performs one unconditional 200, one 304, thumb, preview and original. The 200 transfers all JSON after server initialization. It does not time process startup. A single account lane concurrently logs in, reads /me, saves, removes, bookmarks and undoes. Account figures describe that lane under reader load. The internal fixture also probes 250 /me calls in batches of ten to distinguish 429 from errors. Counts, transferred bytes and SQL belong to a burst. `batch_sql` repeats on each operation row. Use it once per dataset, repetition, phase and client count. It measures pg_stat_statements calls for the source database minus the preceding sampler statement, including concurrent backup calls. It cannot attribute SQL per endpoint.
- Percentiles use sorted successful durations at index ceil(p × n) minus one. Single observations yield the same p50, p95 and p99. The summary is a median of three independent per-burst percentiles. TTFB ends when headers are available, full duration includes stream consumption, and MiB/s divides total bytes by summed individual durations. HTTP timeout is 15 s. Concurrency is a virtual workload, not visitor capacity.
- Ten conditional readers alternate downloads throughout each capture, starting before capture and draining after it. Measured backup pressure therefore includes a short boundary overlap. Restore includes verified drill cleanup, identity, variant and receipt checks. Publication runs on internal data from prepare through a fresh catalog GET exposing the new synthetic release. This measures API visibility. Browser rendering is separately asserted. Database size is pg_database_size and media is deduplicated payload size. Neither includes offsite copies or WAL.
- Stability repeats ten readers and one account sequence with six seconds of idle time after each burst. Around minute 15, one backup runs under continuous additional read traffic. The mixed latency distribution includes all successful operations in the interval. Use the actual elapsed times for rates. Short runs do not establish leak freedom.

## Pressure results

All 72 dataset runs completed. Each of the 288 reader combinations (four profiles × six datasets × four concurrency levels × three runs) includes an account sequence. Of 54,638 timed operations including sustained backup traffic, none returned unexpected status, timed out or hit a rate limit. There were no OOM kills. An additional deliberate rate probe made 3,000 requests across the twelve internal runs. It received 2,832 HTTP 200 and 168 HTTP 429 responses. Those are excluded from the latency distribution.

### Current catalog under 50 readers

Times are milliseconds. Each reader latency is the median of the three run-level p95 values. Login and publication show medians of individual timings. Peak is the highest sampled server MiB across all three runs of that dataset. CPU is the median run mean as percent of one CPU.

| vCPU × GiB | CPU % | Peak | 200 | 304 | Thumb | Preview | Original TTFB | Original total | Login | Publish | Backup | Restore |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1x1 | 70 | 569 | 195 | 112 | 205 | 194 | 299 | 331 | 165 | 207 | 1700 | 2073 |
| 1x2 | 71 | 655 | 285 | 194 | 300 | 341 | 352 | 369 | 174 | 238 | 2155 | 1950 |
| 2x2 | 104 | 647 | 122 | 67 | 71 | 83 | 99 | 106 | 45 | 118 | 685 | 1601 |
| 2x4 | 107 | 711 | 91 | 289 | 74 | 87 | 99 | 111 | 45 | 145 | 725 | 1640 |

### Stress cases

| vCPU × GiB | Dataset | Peak MiB | 200 p95 at 50 | 304 p95 at 10 | 304 during backup at 10 | Backup | Restore |
|---|---|---:|---:|---:|---:|---:|---:|
| 1x1 | 100 | 478 | 144 | 15 | 158 | 591 | 1639 |
| 1x1 | 1000 | 536 | 142 | 67 | 91 | 993 | 1992 |
| 1x1 | 10000 | 737 | 513 | 82 | 179 | 4494 | 9459 |
| 1x1 | unique | 608 | 535 | 389 | 564 | 6808 | 2803 |
| 1x1 | unique100 | 812 | 1313 | 1374 | 1593 | 22338 | 7047 |
| 1x2 | 100 | 546 | 183 | 17 | 168 | 681 | 1818 |
| 1x2 | 1000 | 594 | 163 | 95 | 126 | 1416 | 2618 |
| 1x2 | 10000 | 848 | 803 | 169 | 275 | 6566 | 13295 |
| 1x2 | unique | 686 | 766 | 495 | 583 | 6794 | 3193 |
| 1x2 | unique100 | 1122 | 1621 | 1728 | 1987 | 22801 | 8100 |
| 2x2 | 100 | 581 | 42 | 8 | 30 | 266 | 1518 |
| 2x2 | 1000 | 609 | 84 | 34 | 32 | 487 | 1674 |
| 2x2 | 10000 | 839 | 387 | 46 | 81 | 1686 | 4132 |
| 2x2 | unique | 665 | 177 | 109 | 179 | 2408 | 1935 |
| 2x2 | unique100 | 1119 | 532 | 522 | 683 | 8152 | 3645 |
| 2x4 | 100 | 592 | 28 | 12 | 27 | 297 | 1598 |
| 2x4 | 1000 | 633 | 64 | 38 | 43 | 498 | 1734 |
| 2x4 | 10000 | 818 | 374 | 31 | 85 | 1782 | 4242 |
| 2x4 | unique | 727 | 152 | 96 | 88 | 1310 | 1751 |
| 2x4 | unique100 | 1133 | 580 | 324 | 436 | 4186 | 3018 |

The ten-client baseline also fetches the full catalog, derivatives and an account sequence. The continuous backup mix alternates conditional reads and originals. The comparison shows observed contention and cannot isolate a causal slowdown. In particular, different hosted runners and burst scheduling can dominate small differences. More RAM did not consistently reduce latency. The 100-unique backup fell from 8.15 s on 2×2 to 4.19 s on 2×4, but the original transfer median went from 234 to 292 ms at 50 readers.

### Baseline comparison

| Profile | Previous 304 p95 → current | Previous original TTFB p95 → current | Previous backup → current | Previous restore → current |
|---|---:|---:|---:|---:|
| 1×1 | 681 → 112 | 502 → 299 | 625 → 1,700 | 1,937 → 2,073 |
| 1×2 | 430 → 194 | 370 → 352 | 402 → 2,155 | 1,559 → 1,950 |
| 2×2 | 190 → 67 | 152 → 99 | 396 → 685 | 1,611 → 1,601 |
| 2×4 | 196 → 289 | 160 → 99 | 485 → 725 | 1,697 → 1,640 |

These are current-catalog values at 50 readers in milliseconds, except the isolated operation timers. The old figures used a single run, a shared client budget and one short backup burst. The new figures use the median of three runs, separate client resources, more operations and continuous concurrent reads through backup. Interpret differences as comparisons between experiments, not like-for-like speedups. Full 200 delivery had no historical comparator.

## Mixed stability trials

Each row is one real run. Both made a verified capture under continuous additional traffic. No 429 responses, unexpected errors, timeouts or OOM kills occurred.

| Profile | Duration s | Requests | SQL calls | CPU % | Peak MiB | Backup ms | DB growth MiB |
|---|---:|---:|---:|---:|---:|---:|---:|
| [1×2](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51840629155/job/160270322402) | 1,805.57 | 16,050 | 27,615 | 10.68 | 604 | 2,811 | 0.888 |
| [2×2](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51840629155/job/160270322266) | 1,801.98 | 16,534 | 28,476 | 10.04 | 497 | 1,064 | 0.888 |

The following figures are medians of one-minute observations in each indicated window. Memory is in MiB, event-loop lag and HTTP latency in ms. CPU uses one core as 100%. The approximately 20 ms lag floor reflects the monitor resolution.

| Profile | Minutes | CPU % | RAM | RSS | Heap | PG | FDs | DB connections | Lag p99 | HTTP p95 |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1x2 | 1–5 | 10.6 | 521.4 | 431.1 | 65.6 | 112.1 | 65 | 6 | 48.1 | 193.7 |
| 1x2 | 6–10 | 10.2 | 544.4 | 433.8 | 65.9 | 134.8 | 64 | 6 | 57.8 | 153.1 |
| 1x2 | 14–18 | 10.2 | 563.3 | 444.5 | 66.6 | 135.1 | 64 | 6 | 33.2 | 168.4 |
| 1x2 | 21–25 | 10.1 | 564.4 | 445.3 | 68 | 135.5 | 65 | 6 | 32.2 | 150.4 |
| 1x2 | 26–30 | 10.1 | 564.8 | 445.6 | 67.7 | 135.5 | 64 | 6 | 39.1 | 143.9 |
| 2x2 | 1–5 | 9.7 | 426.7 | 334.4 | 65.7 | 112.8 | 67 | 6 | 21.2 | 77.1 |
| 2x2 | 6–10 | 9.6 | 449.4 | 336.3 | 66.6 | 135.2 | 67 | 6 | 21.2 | 67.7 |
| 2x2 | 14–18 | 9.6 | 465.6 | 344.1 | 67.4 | 135.7 | 67 | 6 | 21.2 | 65.7 |
| 2x2 | 21–25 | 9.5 | 466.7 | 344.6 | 67.4 | 136.1 | 66 | 6 | 21.2 | 63.1 |
| 2x2 | 26–30 | 9.2 | 467.1 | 344.8 | 67.9 | 136.2 | 66 | 6 | 21.2 | 69 |

Most memory growth occurred during warm-up and around backup. From minutes 6–10 to 26–30, median RSS rose by 11.8 MiB on one core and 8.5 MiB on two. The last two windows differed by only 0.3 and 0.2 MiB. Heap growth between those last two windows was −0.3 and +0.5 MiB. No persistent rise in descriptor or connection counts was observed. PostgreSQL held six sampled connections. Every run kept the same 39 objects and 6.396 MiB media payload. DB growth from minute one includes ongoing receipt and session activity. These observations show small residual growth and a plateau after backup. Longer tests and memory profiling would be required to rule out slow leaks.

The archived 1×2 stability job ran for 1,801.34 seconds with 7,040 conditional reads and downloads, no backup, 6.84% mean CPU and a sampled 610 MiB peak. The new 1×2 test sustained a different mix, including complete transfers, credentials and library writes. The higher request count is not a throughput comparison. The older test did not cover 2×2.
