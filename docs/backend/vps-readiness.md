# VPS decision for NDV-037

**Keep Pages static. Public backend cutover is blocked.** The current evidence supports an isolated single-host rehearsal. Hosting, a domain, recurring charges, real author credentials and changing the source of truth require separate decisions. No vendor prices or network performance were sampled.

## Sizing hypothesis

Start a future private trial with 2 vCPU and 2 GiB RAM if the entire package fits the proposed $5–15 monthly ceiling. Obtain a quote including IPv4, bandwidth, disk, taxes and independent backup storage. At 50 virtual clients the current internal catalog on 2 vCPU / 2 GiB gave about 190 ms p95 on conditional catalog reads and 152 ms p95 to image headers. With 1 vCPU / 2 GiB this was about 430 and 370 ms. The unique-download workload was substantially more expensive. Doubling RAM with two cores showed no consistent latency advantage. See the [measurements and limitations](acceptance.md).

Budget separately for the OS, proxy, monitoring, filesystem cache and deploy overlap. The test quotas cover only the two container groups. A 1 GiB limit proved fragile during import and recovery. Prefer 4 GiB if staging media, doing image conversion or running another revision on the same host. Retest under bandwidth shaping and concurrent cold catalog reads, login, backups and writes before admitting real traffic. Establish service objectives and run a longer soak with memory and I/O trends.

**Storage estimate.** At the measured 32.419 MiB per 24 textured synthetic originals plus shared variants, 10,000 similarly sized originals would take roughly 13.2 GiB before unique derivatives. Three local copies alone could exceed 39 GiB. Add actual previews, thumbs, withdrawn versions, database indexes, WAL, logs, staged data, restore space and growth. Measure real exports before choosing disk. A 1 MiB original downloaded 100,000 times would consume about 98 GiB of egress before overhead. The 10,000-row fixture shares files and cannot predict either cost.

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
