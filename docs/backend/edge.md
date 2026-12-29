# NDV-041 · HTTPS edge for ndverse.net

[Issue #74](https://github.com/MaksimOrekhov/neuro-dreams-verse/issues/74) · [Origin and private data](production.md) · [Edge overlay](../../compose.edge.yaml) · [Caddyfile](../../production/Caddyfile) · [Isolated Linux suite](../../.github/workflows/edge.yml)

**No traffic has been cut over.** The private origin remains independently runnable. The public overlay starts real ACME automation. Never start it for a rehearsal. Live acceptance requires [NDV-039](https://github.com/MaksimOrekhov/neuro-dreams-verse/issues/72), explicit owner decisions on DNS, issuance and traffic, and tests from outside the VPS.

## Deployment boundary

```mermaid
flowchart LR
  Browser -->|TCP 80 and 443| Edge[Caddy]
  Edge -->|uplink| CA[ACME CA]
  Edge -->|origin bridge HTTP 8080| Web[nginx]
  Web --> Vue[Static gallery]
  Edge --- Keys[(certificates and edgeconfig)]
  Edge -. disabled GET and HEAD only .-> API[NestJS 3000]
  API -->|data bridge| DB[(PostgreSQL 17)]
  API -->|read only| Media[(media)]
  DB --- PG[(pgdata)]
```

- `compose.production.yaml` alone publishes no ports. Add `-f compose.edge.yaml` to the **same project** for Caddy. Only Caddy joins the outward-facing `uplink`. The internal `origin` bridge also has web and API. Network adjacency permits a connection to Nest, so the static route allowlist and fixed upstream are essential. Caddy never joins `data`, sees database credentials or mounts application storage.
- The edge image uses the version and manifest digest in [production.Dockerfile](../../production.Dockerfile). Recheck [upstream releases](https://github.com/caddyserver/caddy/releases) and the official image digest before shipping. The process runs as 19041:19041 with all capabilities dropped, a read-only root, no privilege escalation and a private 8 MiB tmpfs. The port threshold applies to this network namespace only. No Docker socket. Only the public overlay publishes TCP 80/443. HTTP/3 and UDP are off.
- Admin API and config persistence via API are off. Policy is baked into the image. Only the loopback socket inside Caddy answers `/live` on 9080. This checks process liveness independently of nginx or certificate readiness. Check both HTTPS hosts externally. Restart is `unless-stopped`. Allow 20 seconds to drain inside the 35-second Compose stop period. Health alone does not restart unhealthy services.
- `ndv-production_certificates` holds the entire `/data` tree including private keys and issuer accounts. `ndv-production_edgeconfig` retains `/config`. Both are writable exclusively by the edge in this stack. Never share them between a rehearsal and live service.
- The public surface is the generated site, versioned WebP under `/releases/`, hashed resources and social cards, robots, sitemap, revision, logo and notices. No SPA fallback for missing paths. Hash fragments stay in the browser. The canonical host is fixed even when the path contains a second slash or the query contains another URL. One 308 preserves path and query for HTTP on either host and HTTPS on www. Unknown HTTP hosts get 421. Unknown TLS names fail the handshake. Host and SNI must agree.
- There is **no** backend proxy. A future, separately reviewed allowlist is GET and HEAD only on `/api/v1/catalog`, `/api/v1/works/:slug`, `/api/v1/releases/:slug` and `/media/v1/<work>-<thumb|preview|download>-<version>-<64 lowercase hex>.webp`. Match one canonical slug segment and validate [media names](../../server/src/media/url.ts), verified storage and generation. Require rate limits, same-origin reads, cache isolation, failure and trust-boundary tests first. No wildcard API mount. Keep account, identity, library, author, publication, private review, health, debug, metrics, admin and documentation routes closed.

### Desktop previews on the static origin

The first static release keeps the Pages Desktop gallery at `#/desktop`. Build
the web image with the default `VITE_CATALOG_MODE=static`. Only this branch uses
the Pages preview flags and Vite production mode. Migration keeps origin mode.
A tracked `app/desktop/catalog.json` stops the static build until the first
published edition and its serving policy have been reviewed together.

The build context lists the 13 reduced NDV-051B WebPs individually. The site
export and the release archive reader check each slug and SHA-256 against the
[preview manifest](../../app/src/moonlight/desktop/previews.json). No original
or Desktop download endpoint is included. The only new public path format is
`/assets/ndv-<slug>-<8-character Vite hash>.webp`. The nginx previous-assets
fallback covers these URLs during a compatible upgrade and rollback.

For acceptance, open `#/desktop?view=neon-passage` directly, reload, check
that the WebP decodes, confirm **Preview only** and the absence of a download
action, then return to Desktop. Check all 13 HTTPS bodies against the manifest
before and after rollback. An unhashed preview, the source manifest,
`/desktop/catalog.json` and `/api/v1/desktop` must return 404.

## HTTP policy

Caddy terminates TLS and speaks plain HTTP to the fixed upstream `web:8080`. Treat the socket peer as the client. No CDN or trusted incoming proxy ranges. Discard client Forwarded, X-Real-IP, routing overrides and credentials. Replace X-Forwarded-For with the socket address, set X-Forwarded-Proto to HTTPS and pin both Host and X-Forwarded-Host. nginx does not interpret any forwarding header as authorization. Verify source preservation externally on both IP families before using it for abuse controls. Docker NAT or another proxy can obscure the original address. See [Caddy proxy defaults](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy).

| Control on apex HTTPS | Reason |
|---|---|
| CSP default none, script self | Only bundled JavaScript. No eval or executable inline scripts |
| Style self and inline, img self/data/blob, font self | Vue dynamic tints, CSS positions, local fonts, decoded WebP, Canvas and JPEG objects |
| Connect self/blob, base self | Fetch verified images and use the relative page base without permitting third-party endpoints |
| Frame ancestors, object and form action none, X-Frame-Options DENY | Prevent framing, plugins and offsite form submissions |
| Referrer-Policy no-referrer, nosniff | Avoid sending paths or query strings as referrers. Enforce served MIME types |
| Permissions-Policy | Deny camera, microphone, location, payments and USB. Allow same-origin sharing and clipboard writes with browser user activation |
| GET and HEAD, body rejection, 1 KB backstop, 16 KB headers | Static reads require no upload. Reject writes and bound resource use |
| Read headers 5 s, body 10 s, write 60 s, idle 30 s | Bound connection occupancy while allowing image downloads |
| Upstream dial 2 s, response headers 5 s, read 30 s, write 10 s | Fail promptly on an unavailable local service. Return a generic error without upstream details |

No access logs. The default Caddy logger discards runtime events and nginx discards request errors as well as access lines. This deliberately sacrifices automatic ACME troubleshooting detail to avoid logging IP addresses, cookies, headers, raw URLs, tokens and sensitive queries on errors. Docker's local driver caps container streams at three 5 MB files. Monitor aggregate health, status, latency and certificate expiration externally. Never turn on access/debug logs against user traffic. Reproduce in the isolated suite with synthetic data. URLs can remain in browser history even when the server keeps no log.

HSTS is absent. After reliable issuance, renewal, rollback and recovery have been observed and approved, first use `Strict-Transport-Security: max-age=300` on both HTTPS hosts. Watch failures, increase to 86400 and later 2592000 across separate observation windows. No includeSubDomains or preload. To unwind, serve max-age=0 over valid TLS and keep TLS available through the longest previous lifetime.

## Cache and upgrades

| Files | Policy and checks |
|---|---|
| HTML, robots.txt, sitemap.xml, revision.json, logo, notices, licenses, background | no-store. Suppress mtime validators on mutable files to prevent a false 304 across equal-size, same-second releases |
| Fingerprinted JS, CSS, WOFF2 and approved Desktop preview WebP | public, immutable for one year. nginx ETag and If-None-Match give 304 |
| Versioned WebP | immutable for one day, ETag and 304. Always increment the version for changed bytes. Preserve published files during compatible upgrades |
| Social JPEG | content hash, immutable for one year, ETag and 304 |
| Text negotiation | [Caddy encode](https://caddyserver.com/docs/caddyfile/directives/encode) chooses zstd or gzip for compressible responses. No redundant upstream compression or recompression of WebP and JPEG |

Keep adjacent reviewed **plain web images** and their IDs. For a compatible switch build a paired image with [compose.compat.yaml](../../compose.compat.yaml). Its current HTML and revision come only from the active release. nginx can fall back to the adjacent image only for hashed assets and social cards. Only pair tags with the same approved, immutable media inventory. Never pair a release carrying withdrawn material. For removals use a clean image and plan cache expiry and a forced reload. Tabs spanning more than one release and previously downloaded copies cannot be recalled.

```bash
# With the edge() function below and both plain images loaded
export NDV_PREVIOUS="$OLD_TAG" NDV_TAG="$NEW_TAG"
pair() { edge -f compose.compat.yaml "$@"; }
pair build web
pair up -d --wait --no-deps --no-build --pull never web
curl -fsS https://ndverse.net/revision.json
# Compatible rollback, after confirming the old image and data contract
export NDV_PREVIOUS="$NEW_TAG" NDV_TAG="$OLD_TAG"
pair build web
pair up -d --wait --no-deps --no-build --pull never web
```

Verify all links and asset responses against the selected tag. Keep the paired overlay and its environment in subsequent full-stack commands until the transition ends. Caddy resolves the same service name after recreation. A single host can briefly return 502. Schedule a maintenance window, keep the same proxy during web-only changes, and use [NDV-040 recovery rules](production.md#release-management) for any migration or media change. For an edge change, validate the new image separately, keep the current volumes, replace only caddy and restore the old edge tag if probes fail. Never switch images across an incompatible state format without a tested recovery copy.

## DNS evidence and planned changes

On 2026-12-26 UTC, read-only queries to `netcup.firstns.cc` and Google Public DNS showed the following. These values describe DNS, **not an identified VPS address**. Repeat immediately before a change. A public lookup cannot enumerate or back up a zone.

| Name | Observation | Proposed change after approval |
|---|---|---|
| @ A | 46.38.243.234, TTL 3600 | Replace with the verified `<VPS_IPV4>` |
| @ AAAA | No answer | Leave absent until independent IPv6 verification. Then use `<VPS_IPV6>` |
| www | NXDOMAIN for A, AAAA and CNAME | Add CNAME to `ndverse.net.` only if no conflicting record exists. It will inherit IPv6 when enabled |
| @ MX, TXT | No answers in these queries | Preserve current and newly added records, including subdomain mail and verification records |
| @ CAA | No answer via Google | Recheck effective CAA for both names and the selected issuer before ordering |
| @ NS and SOA | Authoritative TTL 86400, SOA serial 1 and negative TTL 86400. Google reported 21600 seconds remaining for NS and SOA | Leave delegation, DNSSEC and SOA untouched |

Authoritative servers were `netcup.firstns.cc`, `netcup.secondns.at`, `netcup.thirdns.de`, `netcup.fourthns.systems` and `netcup.fifthns.com`. Cached NXDOMAIN for www can outlive a reduced A TTL. Allow at least the observed negative lifetime for earlier negative responses. See [Netcup DNS settings](https://www.netcup.com/en/helpcenter/documentation/domain/dns-settings) and [connecting a server](https://www.netcup.com/en/helpcenter/documentation/domain/connecting-domain-server).

A read-only check of the Netcup zone on 2026-12-29 found only the same apex A
record with TTL 3600 among editable records. The proposed change still covers
only that row and a new www CNAME. To restore this snapshot, revert the apex A
and its TTL above and remove the newly added www alias only if it still matches
the approved change. Use a fresh private snapshot if the zone has changed.
Keep the independent Pages URL available throughout.

### First connection checklist after NDV-039

1. **Prepare the host.** Verify the actual amd64 host (Debian 13 on Netcup, Ubuntu 24.04 in CI), updates, clock sync, non-root SSH administration, recovery console, off-host backups, monitored free space and the local Docker daemon and builder. Confirm the assigned addresses and routing in the owner-controlled server panel. Check both the host input and Docker forwarding paths. Keep the public bindings IPv4-only until IPv6 has been separately verified and approved. Check Netcup and host firewall policy including Docker forwarding. Preserve restricted SSH. Allow inbound TCP 80/443 only for the public site, plus necessary ICMP/ICMPv6. Check that 2019, 3000, 5432, 8080 and 9080 have no public listeners. Require outbound DNS, time and issuer HTTPS. Disable any other HTTP listener before binding.
2. **Prepare the release.** Record SHA, plain web and edge image IDs, configuration, migration state, paired backup and contact for rollback. Keep stateful commissioning blocked until the recovery requirements of NDV-045 are met. Follow [origin commissioning](production.md#first-start-on-a-clean-linux-host) with `dc` and verify the private services. Build on a separate clean Linux host if possible. Transfer reviewed images as described in NDV-040. Run the internal CA workflow on the exact candidate. Keep the Pages URL available and announce the change window.
3. **Snapshot DNS.** In Netcup Customer Control Panel choose Domains, the domain management action for ndverse.net and the DNS tab. Save a dated export or screenshots of the entire zone with host names, types, targets, priorities and TTLs in private operations storage. Record the results of the DNS commands below. Check for aliases, wildcards, delegated names, DNSSEC and restrictive CAA. Verify the previous endpoint will remain available during rollback. Stop on any unexplained difference.
4. **Get explicit owner approval for the DNS edits, actual public certificate order and traffic window before the first change.** A DNS edit itself can direct visitors to the new host. The owner must accept the brief first-issuance window or choose a separate pre-issuance plan before proceeding. No unattended workflow performs these actions. If permitted by the panel, lower affected positive TTLs to 300 seconds at least one previous TTL ahead, ideally 24–48 hours. If only zone-wide TTL is available, retain it unless the wider change is approved.
5. **Validate the edge offline.** Use the same project and credentials as the private stack. The first commands below only build and adapt the configuration. Validate with the internal issuer on a separate disposable project. Use the already loaded image instead of building on the VPS when available. Run with the confirmed immutable `NDV_TAG`. A successful adaptation cannot confirm CA reachability.
6. **Apply the approved A and www changes.** In the DNS tab edit the existing apex A row and add the www CNAME. Save DNS records after comparing the diff with the approved two rows. Never reset the zone or change nameservers. Keep MX, TXT, SPF, DKIM, DMARC, SRV, unrelated aliases and any existing CAA intact. Stop if current AAAA would send clients to a different host. Verify both names at all authoritative servers and recursive resolvers. Allow for provider propagation, including negative caching.
7. **Start the approved public edge.** Once both names resolve correctly and challenge ports are reachable, execute the live start below. Allow [automatic HTTPS](https://caddyserver.com/docs/automatic-https) to obtain and renew certificates for both names. The explicit ACME issuer uses its production directory. Do not retry in a tight loop. Never run this step in CI. Keep HTTP reachable for challenges and redirects. A loopback health result never substitutes for live HTTPS verification.
8. **Verify externally before announcing success.** From an independent network inspect DNS, both valid names, chain, expiry, SAN, one-hop redirects and both network families as applicable. Test the gallery, downloads, social crawlers, 404s, private routes, firewall and absence of sensitive logs. Check latency, CPU, space, open connections and restart persistence. Monitor expiry daily and alert well before expiry, for example at 21 and 7 days, then confirm a real renewal. Record the external observations and timestamp. Keep HSTS off initially.
9. **IPv6 is a separate gate.** With valid certificates already present, test the assigned address directly from an external IPv6 network using the overrides below. Verify TCP, ICMPv6, Docker forwarding, client address, HTTP redirects, HTTPS, www, private route denial and both host firewalls. Only after owner approval add AAAA and verify normal `curl -6` for both names. If any test fails, leave AAAA absent. After stable observation restore the chosen normal TTL, typically 3600 seconds.

```bash
# Private shell with the project environment and host checks from NDV-040
edge() { docker compose --env-file scripts/acceptance.env -p ndv-production \
  -f compose.production.yaml -f compose.edge.yaml "$@"; }
edge config --quiet
edge build caddy
edge run --rm --no-deps -T caddy adapt --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
# LIVE ONLY after the explicit approvals and DNS checks above
edge up -d --wait --no-deps --no-build --pull never caddy
edge ps
```

```bash
# Save before and after results. The +ttlid column is in seconds.
for server in $(dig +short NS ndverse.net) 1.1.1.1 8.8.8.8; do
  for host in ndverse.net www.ndverse.net; do
    for rr in A AAAA CNAME CAA MX TXT SOA NS; do
      dig @"$server" "$host" "$rr" +ttlid +noall +comments +answer +authority
    done
  done
done
# External verification after live approval. Do not use insecure TLS options.
for host in ndverse.net www.ndverse.net; do
  curl -4 -sSI "http://$host/robots.txt?a=1&b=2"
  curl -4 -fsSIL --max-redirs 1 "https://$host/robots.txt?a=1&b=2"
  openssl s_client -connect "$host:443" -servername "$host" -verify_hostname "$host" \
    -verify_return_error </dev/null | openssl x509 -noout -dates -issuer -ext subjectAltName
  curl -6 --resolve "$host:80:[<VPS_IPV6>]" -sSI "http://$host/"
  curl -6 --resolve "$host:443:[<VPS_IPV6>]" -fsSI "https://$host/"
done
curl -fsS https://ndverse.net/revision.json
curl -fsS https://ndverse.net/sitemap.xml
curl -sSI https://ndverse.net/api/v1/catalog  # expect 404
```

**DNS rollback.** Freeze releases. Prefer restoring the last compatible web and edge images for an application failure. For a routing failure use the saved CCP snapshot, restoring only changed records and TTLs. Remove only the new www alias and new AAAA if originally absent. Restore the exact previous apex A if it is still the approved fallback. Verify every authoritative answer and at least two recursive views. Keep both sites and valid certificates running until caches and the longest previous TTL have drained. A restored parking record is not a gallery fallback. Share the independent [GitHub Pages site](https://maksimorekhov.github.io/neuro-dreams-verse/) directly. Do not add a Pages custom domain or disable its workflow. Old Pages hash links keep their original base. localStorage and IndexedDB are separate per origin. Guest libraries stay in the original browser and origin. There is no automatic migration, cross-origin read or account sync. Preserve the old browser data.

## Certificate recovery and diagnosis

Schedule a short outage and stop only the proxy with `edge stop caddy`. Locate both volumes using `docker volume inspect` on the confirmed local engine. Use a root-only encrypted backup destination outside the checkout. Preserve the complete directories with numeric IDs, modes, hidden entries and timestamps. For example, on a rootful Linux host with an encrypted filesystem mounted at `$VAULT`, use the following as a privileged backup operator.

```bash
set -eu
umask 077
mountpoint -q "$VAULT"
backup=$(mktemp -d "$VAULT/ndv-edge.XXXXXXXX")
for v in ndv-production_certificates ndv-production_edgeconfig; do
  src=$(docker volume inspect --format '{{.Mountpoint}}' "$v")
  test -n "$src" && test -d "$src"
  tar --numeric-owner -cpf "$backup/$v-$NDV_TAG.tar" -C "$src" .
done
# Start the existing approved service after the copy
edge start caddy
```

Keep a sealed off-host copy, checksum and key recovery instructions separately. Do not put keys in CI, tickets, Git, logs or image layers. Rehearse on isolated empty volumes with no egress. For restoration stop Caddy, preserve the current volumes separately, create clean target volumes with the same project and verify they are empty. Extract only a verified trusted archive using `tar --numeric-owner -xpf "$archive" -C "$empty_mountpoint"`. Verify owner 19041, private file permissions and configuration compatibility. Start the approved image against the restored pair and compare both leaf fingerprints and expiry from outside. Revoke and replace compromised keys instead of restoring them.

| Symptom | Check |
|---|---|
| Wrong address or www missing | CCP diff, zone serial, cached NXDOMAIN, wildcard and resolver TTL. Check both IP families |
| TLS missing or expiring | SNI, clock, issuer status and limits, DNSSEC, CAA, TCP 80/443 and A/AAAA reachability. Verify writable /data, space and project identity |
| HTTP 421 or repeated redirects | Original Host, SNI and unintended upstream proxies. Use the exact apex or www names |
| 502 or 504 | Check web health and the internal origin network. Test `edge exec -T web wget -qO- http://127.0.0.1:8080/revision.json`. Check the image tag before rolling back |
| Stale or missing assets | Match revision, headers, immutable names and both adjacent image IDs. Confirm no intermediary is caching HTML |
| Lost diagnostic detail | Check `edge ps`, container exit state, offline validation and external probes. Recreate with synthetic inputs in CI |

## Isolated verification

Use [Caddy HTTPS](../../.github/workflows/edge.yml) on disposable Ubuntu 24.04 amd64 with Node 22.22.0, local rootful Linux Docker with Compose supporting `!override`, cgroup v2 and the default builder. Both jobs invoke `localDocker` for every Docker call, pin the daemon endpoint and ID, label temporary project resources and verify ownership before teardown. They neither start database services nor use a production project or external DNS for test requests. Build-time downloads require the registry and package mirrors.

```bash
node --test scripts/acceptance-docker.test.mjs
node --experimental-strip-types scripts/edge.mjs integration
node --experimental-strip-types scripts/edge.mjs benchmark
```

The driver checks the production model, adapts public policy offline and starts only the internal issuer. It uses ephemeral loopback ports for the Node probes and internal network aliases for both hostnames for browsers. Only the local **public** CA certificate goes into the disposable client. Node uses that CA explicitly, Chromium and Firefox receive NSS trust and WebKit receives OS trust. There is no host trust-store install or TLS bypass. The untrusted-client probe must fail. The browser container never gets private keys, a host checkout mount, or access to the origin bridge.

The origin build enables the same collection sharing controls as Pages, including on legacy collection hashes. The suite visits every published route and verifies the actual receipts, original bytes, canonical and social links. Synthetic share and clipboard handlers check browser integration without invoking OS share sheets. Chromium also uses the real browser clipboard. Touch and desktop viewports exercise all three engines. A temporary nginx response probe checks the forwarded headers and is then removed. A separate disposable copy creates a different JS hash for the release transition. The release test checks tag changes and fetches the assets referenced by the previous HTML plus lazy chunks, fonts and social cards, verifying byte identity across update and rollback. This exercises a stale document's requests, not a guarantee of uninterrupted service during container replacement.

## Linux measurements

The job produces `.local/edge-results/benchmark.csv` as a CI artifact. Each scenario runs three times with 1, 10, 25 and 50 concurrent clients. Each trial issues at least 100 requests and at least four per client. Warm trials prefill the pool and verify socket identity. Cold HTML opens one connection per request without a reusable TLS session cache. Times are client-side HTTP/1.1 over Docker loopback, without compression or WAN delay. Direct samples use a temporary private nginx port. Browser checks use normal protocol negotiation. Compression is tested separately.

Each row contains nearest-rank p50, p95 and p99 for full response latency, time to response headers (TTFB proxy) and TCP-connect to secureConnect. A zero handshake indicates no new TLS operation. Throughput divides successful responses by wall time. Client connections count distinct sockets. Service counters use cgroup CPU usage and the greater of two memory.current samples, interface receive/transmit deltas and established TCP sockets across all interfaces at trial end. They include upstream keep-alives. CPU percentages are fractions of one core over the counter interval including probe overhead. Short trials can understate bursts. Memory samples can miss peaks. Containers are capped at 0.15 CPU / 96 MiB for nginx and 0.25 CPU / 192 MiB for Caddy.

The steady limits including DB and API total **1.70 vCPU and 1952 MiB**. A single maintenance job raises the ceilings to 2.00 vCPU and 2464 MiB. On a decimal 4 GB host that leaves about 1351 MiB for Linux, Docker, monitoring and other activity during maintenance, with no CPU headroom at the ceilings. Build off-host and avoid overlapping maintenance with peak traffic. Budget protected state and rotated logs within the existing system allowance on the 80 GB disk. Check actual disk, inode and memory pressure, external latency, bandwidth and connection limits at Netcup before launch. The runner is not a capacity guarantee.

### Recorded runner sample

[Ubuntu 24.04 job 160620796863](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51950402716/job/160620796863) at `d3138b85a1833356420730ea80242441ff9b1cf9` · [168 trial rows](edge-results/benchmark.csv). Regenerate both charts with `node scripts/edge-report.mjs docs/backend/edge-results`. Each subsequent CI run publishes its own results.

All 21,000 measured requests succeeded with zero timeouts. For one warm client median HTML p95 was 0.34 ms direct and 0.61 ms via HTTPS. Cold HTTPS HTML p95 was 2.59 ms with a 1.02 ms handshake p95. At 50 clients the median p95 for HTML increased from 8.50 to 84.52 ms with HTTPS. Preview went from 79.42 to 187.89 ms. The original WebP went from 93.31 to 297.34 ms and throughput fell from 970 to 285 requests/s. The proxy's highest memory sample was 25.58 MiB, nginx's was 4.34 MiB. Short-interval CPU estimates reached 26.25% of a core for Caddy around its 25% quota. Sampling boundaries and quota periods differ. Expect throttling on bursts, especially for images and new handshakes. The [earlier runner](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51949173284/job/160616973931) measured 511 ms p95 on the original download at 50 HTTPS clients. Check real peak concurrency before adjusting caps.

![Origin and HTTPS latency](edge-results/latency_p95_ms.svg)

![Origin and HTTPS throughput](edge-results/rps.svg)
