# Anonymous document counts on ndverse.net

This opt-in operator setup only affects the static VPS origin. No new ports,
cookies, browser code, third-party collectors or changes to the site publisher.
The web container must use UTC and the existing 16 MiB tmpfs on /tmp.

Count successful GETs of HTML with a browser-like UA and Sec-Fetch-Dest=document.
Exclude common bot strings, empty agents, prefetch, health probes, downloads,
errors and asset loads. This measures **document loads**, not people, sessions
or internal Vue route changes. Reloads count again. Some bots can look like
browsers and older browsers may omit fetch metadata. PostHog settings are
independent. Never derive visitor identities from these counts.

Only a plus sign and newline are appended per match to an hourly RAM file.
No request details or per-request timestamps are logged. The timer reads
file sizes roughly once a minute, rolls up UTC hours in a root-only directory
and removes finished buckets after one hour of grace. The last 30 days
are kept locally. A restart can lose the unsampled tail. A full tmpfs or
stopped collector can cause undercounting. Check the last sample time.

## Installation

Run tests with python3 -B test_traffic.py on a machine with nginx on PATH.
Set TEST_NGINX to override its location. On the VPS, inspect the source at
a fixed revision and run bash install.sh as root from its traffic directory.
The installer backs up the active configuration, preserves its bind mount,
checks syntax, reloads nginx gracefully and runs the existing HTTPS verifier.
It does not change Caddy or enable a public statistics endpoint.

Run sudo python3 -IB /opt/ndv-public/traffic.py for daily totals in Cyprus time.
Check systemctl status ndv-traffic.timer and journalctl -u ndv-traffic.service.
To check collection, note the current total, load the site once in a browser,
wait for the next sample and compare. A normal curl request must not count.

## Disable

Stop the timer and service. Restore only the access_log off directive if
other nginx settings have changed since installation. Otherwise use:

    cd /opt/ndv-public
    systemctl disable --now ndv-traffic.timer
    systemctl stop ndv-traffic.service
    cat nginx.before-traffic > nginx.conf
    docker exec ndv-public-live-web-1 nginx -t && docker exec ndv-public-live-web-1 nginx -s reload
    bash host.sh verify

Review the remaining backup, units and aggregate files before removing them.
