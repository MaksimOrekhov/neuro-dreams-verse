# VPS decision for NDV-037

**Keep Pages static. Public backend cutover is blocked.** The current evidence supports an isolated single-host rehearsal. Hosting, a domain, recurring charges, real author credentials and changing the source of truth require separate decisions. No vendor prices or network performance were sampled.

## Sizing decision

Use **2 vCPU and 2 GiB** for a private pilot if the total quote fits the proposed $5–15 monthly ceiling including IPv4, bandwidth, disk, taxes and independent backup storage. [Full results](acceptance.md) and [range tables](acceptance-ranges.csv) cover the measurements below. All server limits exclude OS overhead, browser, HTTP generator, production proxy and monitoring.

| Budget | Decision and evidence |
|---|---|
| 1 vCPU / 1 GiB | Enough for small supervised closed tests. The revised 18 runs passed with a sampled peak of 812 MiB and no OOM, but an earlier 10k run failed. A VM with 1 GiB total needs additional headroom. Avoid sustained traffic or concurrent maintenance. |
| 1 vCPU / 2 GiB | Viable for a low-volume private start with scheduled backups. The current 50-reader full catalog p95 was 285 ms, rising to 1,621 ms on 100 unique originals. More RAM cannot compensate for CPU pressure. |
| 2 vCPU / 2 GiB | Preferred. With the same 2 GiB, the current 50-reader 200 p95 fell from 285 to 122 ms and original transfer from 369 to 106 ms. At 100 unique originals the corresponding figures were 532 and 234 ms. These are medians over three hosted-runner trials. |
| 2 vCPU / 4 GiB | Consider when concurrent image processing, staging, deployment overlap or measured working sets exceed the smaller host. Backup for 100 originals was faster at this tier. Interactive improvements were inconsistent. |

The most demanding paths were full catalog transfer with large JSON, verification of many distinct media objects, backup under continued downloads and restore of many metadata rows. For example, 10k shared works took 4.13 s to restore on 2×2 against 1.60 s for the internal catalog. The current 2×2 50-reader login median was 45 ms. One account sequence per burst is insufficient to predict simultaneous user registration costs. Real egress and reverse proxy behavior have yet to be measured. A 1 MiB original delivered 100,000 times would consume about 98 GiB of egress before headers.

## Storage planning estimates

The working set has 6,707,006 bytes across 13 internal works. The current public edition has 3,262,314 bytes across four works, of which 1,040,882 bytes are thumbnails and previews. These are small samples. Recalculate from each new export. The 100-image pressure set measured 135.041 MiB including one shared 0.022 MiB derivative. The heavy scenario pairs the remaining synthetic originals with the average derivative bytes from the real edition.

| Works | Internal mix GiB | Public mix GiB | Heavy mix GiB | Heavy mix with three copies and 25% margin GiB |
|---:|---:|---:|---:|---:|
| 100 | 0.048 | 0.076 | 0.156 | 0.59 |
| 1,000 | 0.480 | 0.760 | 1.561 | 5.85 |
| 10,000 | 4.805 | 7.596 | 15.609 | 58.53 |

These are payload projections using mean bytes per work multiplied by count, without future deduplication. The last column assumes one active copy, one local backup and one restore target. Reserve additional space for the OS, deployment images, temporary derivatives, WAL, logs, indexes and historical versions. The measured 10k shared-file database was about 26 MiB for a nearly empty user base. It cannot predict account growth, receipts or WAL. Keep another encrypted copy off-host. If the total disk budget cannot fit restoration plus retention and operating headroom, or media egress and recovery time dominate the budget, evaluate object storage before the next release. Validate its adapter, binding, integrity, deletion and recovery semantics separately. There is no universal work-count threshold.

## Required before public launch

Prioritize a real production origin and proxy, separate author trust, secrets and cookie policy, fair request limits, reliable offsite recovery and alerts. For performance, cache immutable verified variants at the edge, bound concurrent transfers, and measure bandwidth under realistic network conditions. Test compression and a smaller initial projection or pagination as the catalog grows. Keep the full revision contract and integrity checks while benchmarking alternatives. Isolate or schedule backup I/O, then repeat tests with agreed latency targets on the intended host. The rehearsal is insufficient to set a public traffic limit.

## Launch gates

Ready describes a verified local control. Partial means an existing mechanism needs production work. Blocked means a prerequisite is missing. Not tested identifies an unexercised environment.

| Area | Status | Evidence and remaining work |
|---|---|---|
| HTTPS and reverse proxy | Blocked | Vite is a development proxy. Provision a production edge, certificates and renewals. Constrain forwarded headers, upload sizes, timeouts and private routes. Test redirects, renewal and upstream failure. See [Caddy HTTPS prerequisites](https://caddyserver.com/docs/automatic-https). |
| Domain and DNS | Not tested | No zone changes. Plan A/AAAA, TTL, certificate validation, old destination and timed rollback. Keep Pages independent. |
| Secrets | Partial | Ephemeral random lab credentials and separate runtime role. Replace environment injection with restricted runtime secrets, documented rotation, recovery keys and redaction checks. Never expose the Docker socket. |
| Cookies and sessions | Partial | HttpOnly, SameSite Strict, revocation and expiry. HTTPS selects Secure and a host cookie. Identity requires loopback. Review the intended origin, session lifetimes, account recovery and secure browser behavior on the actual domain against [OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html). |
| CORS and CSRF | Partial | Same-origin development proxy, Host and Origin checks, fetch metadata and mutation header. Validate a production trust boundary and cross-site rejection behind the edge. Keep publication separate. |
| Rate limiting | Partial | Per-process minute budgets and hashing concurrency bounds. Define abuse controls across restarts, fair user limits, trusted client addressing and alarms. |
| PostgreSQL isolation | Ready | Internal network, no published database port, runtime role distinct from migration admin. Revalidate host firewall and least privilege on a real machine. Keep test admin credentials out of production API processes. |
| Off-host backup | Blocked | v2 verification and clean-volume drill on one daemon. Provision independent encrypted retention, separate decryption key custody, transfer verification, scheduled restore tests and agreed RPO/RTO. See [backup](backup.md) and [PostgreSQL recovery options](https://www.postgresql.org/docs/17/backup.html). |
| Monitoring and alerts | Partial | Live and ready probes plus [diagnostics](operations.md). Add external checks, response and SQL latency, failed login counts, restart/OOM alerts, backup age, paging and escalation ownership. |
| Log rotation | Blocked | No verified production sink or retention policy. Configure bounded logs, redaction and a rotation drill. See [Docker logging](https://docs.docker.com/engine/logging/configure/). |
| Disk limits | Partial | Simulated restore refusal and pressure checks. Bound WAL, images, journals and backup retention. Alert on bytes and inodes with sufficient room for a second copy. |
| Updates and rollback | Partial | Selective synthetic withdrawal and isolated data recovery exercised. Need versioned production images, a compatibility window, migration rehearsals and cutover rollback below. |
| S3/R2 | Not tested | LocalStorage relies on local identity, atomic staging and verified bytes. Prototype conditional writes, checksums, versioning, orphan cleanup and restoration against the chosen [compatible operations](https://developers.cloudflare.com/r2/api/s3/api/). |
| Persistent NeuroStudio author access | Blocked | Rehearsal accepts synthetic input, a fixture database and ephemeral authority only. No permanent author channel. Design independent scoped author authentication, revocation, audit, upload limits and recovery. Preserve approval digest, terminal confirmation and immutable receipts. |

## Rollback rehearsal and future decision

The lab commits two editions, withdraws only the second and compares the surviving projection and libraries. It destroys disposable source volumes only after verifying a sealed generation. Recovered users sign in again before the next synthetic publication. This demonstrates data recovery. No traffic switch was rehearsed.

For a future upgrade, record image and schema versions and verify a restorable copy first. Stop writers, preserve the old database and media as a pair, migrate a separate candidate, validate readiness, catalog digest, logins, downloads and receipts, then switch only after approval. If any check fails before writes resume, route back to the untouched compatible pair. After candidate writes, freeze both and reconcile acknowledged changes before switching. Never edit old migrations or reuse allocated IDs. See [clean-host recovery](disaster-recovery.md).
