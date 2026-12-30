# Public site on a standalone VPS

The static delivery path serves ndverse.net and redirects www to the apex. GitHub Pages stays online. The stateful VPS workflow and the NDV_VPS_ENABLED and NDV_AUTO_DEPLOY variables stay disabled. This host has no production database, application API, Actions runner, deploy key or GitHub token.

## How a publication reaches the site

NeuroStudio keeps its existing release PR and main workflow contract. Both the verified release-only and full routes build the production web target for the root origin. CI checks the archive against the published gallery, compares the revision ledger with the browser-tested Pages build and exercises the host extractor. The additional Pages directory ndv-public contains a public pointer and its content-addressed, uncompressed tar. The Actions artifact name records the digest independently of Pages. No container, private original, operator file or executable server hook is shipped in that tar.

The unprivileged timer checks the pointer approximately every three minutes. A change requires successful push runs for quality and backend on main. Full builds also require acceptance, local-stack, production, edge and deployment. The digest marker must exist on the matching quality run. GitHub needs to report the same main head after the download. A stale pointer, missing check, expired marker, rate limit or unavailable Pages leaves the current release intact. After 30 days without a fresh release marker a new installation needs a fresh verified main build. This process trusts main, the repository administrators and Actions. Changes to operator scripts, accepted paths, the web server or containers require a separate manual review and install. The hosted updater only writes site content.

## First cutover

Use a clean amd64 Docker host with the reviewed NDV-039 network policy, Python 3.11+ and Compose with !override support. Preserve the existing DNS records and a separate administrator session. Use the reviewed commit and verify the checksum of install.sh out of band before executing it as root. Run bash install.sh FULL_COMMIT_SHA. The installer checks the contents of the other files, pins images and installs the disabled service. It runs only prepare and check. If the check is waiting for CI, rerun bash host.sh check from /opt/ndv-public after all push checks pass.

1. Require both private HTTPS passes, including after the Caddy restart, and confirm the IPv4 address independently. The probe binds loopback and stores a separate internal CA.
2. With cutover approval run bash host.sh open. Check the two IPv4 forwarding rules for the ndv-web bridge. Keep SSH, other services and IPv6 unchanged.
3. Set only the apex A to the server IPv4 and www CNAME to ndverse.net. Run bash host.sh live to start public Caddy with persistent ACME data. Allow DNS and certificate issuance to settle.
4. Run bash host.sh verify and check both public hostnames externally, including HTTP redirects, a gallery route and revision.json. Run bash host.sh enable for unattended updates after TLS passes.
5. Check systemctl list-timers ndv-public.timer and journalctl -u ndv-public.service. Compare the public revision to main after a full and a release-only push. Pages success can precede VPS activation.

## Recovery

Disable ndv-public.timer before manual intervention. The updater keeps one previous revision and switches a symlink atomically. HTTPS failure restores the old selection and holds further updates with a pending link. On an interrupted activation the next sync restores the previous site. Confirm current, previous, pending, the service journal and the served revision. After a fix on main, with the service stopped and the previous site verified, unlink only the pending symlink and run bash host.sh enable. For a manual rollback from a working release run bash host.sh rollback, which leaves the timer disabled. Confirm the corrected release before enabling again.

For a full cutover reversal restore the saved DNS records, allow cached clients to drain and run bash host.sh close. It checks the original firewall backup, takes down only the live project and restores only the ndv table. Keep the TLS directories and release history. Never flush the entire nftables ruleset.

## NDV-058 rollout on an existing VPS

Before merging the new app, deploy the reviewed Caddyfile to the static host. The update timer only replaces content. Do not rerun install.sh. Keep a backup of the installed Caddyfile and verify.py outside the bind mounts. Check the new files against the hashes in the reviewed install.sh. Validate Caddy's config with the live issuer and the same Docker image. Recreate only the live caddy service if the bind-mounted file was replaced. Preserve /data and /config.

Check GET /gallery, /desktop and /avatar/pearl-orbit directly over HTTPS. They must return the same shell bytes as /, while /api/gallery and /assets/missing.js must return 404. Generated wallpaper and collection pages must still contain their own canonical metadata. Until the new app ships the old shell still uses hash navigation.

After the new release is active, use the new verify.py with bash host.sh verify, then open a nested URL in a fresh tab, refresh and check Back/Forward. The receipt in revision.json intentionally remains identical to Pages for Studio verification. On rollback restore the previous app before reverting the edge configuration.
