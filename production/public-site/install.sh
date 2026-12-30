#!/bin/bash
# First-time installation from an operator-reviewed, immutable commit.
set -euo pipefail
rev=$1
[[ $EUID = 0 && $rev =~ ^[0-9a-f]{40}$ ]]
dest=/opt/ndv-public
for f in "$dest" /var/lib/ndv-public /var/lib/ndv-tls /root/ndv-public-before.nft /etc/systemd/system/ndv-public.{service,timer}; do
  [[ ! -e $f && ! -L $f ]] || { echo "Existing installation: $f"; exit 1; }
done
if getent passwd ndvpublic >/dev/null; then exit 1; fi
umask 077
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
cd "$tmp"
base=https://raw.githubusercontent.com/MaksimOrekhov/neuro-dreams-verse/$rev/production
for f in Caddyfile nginx.conf public-site/{host.sh,verify.py,compose.yaml,live.yaml,ndv-public.service,ndv-public.timer,publish.py}; do
  curl -fsS --proto '=https' --max-time 40 --retry 2 "$base/$f" -o "${f##*/}"
done
sha256sum -c - <<'HASHES'
307afb21795befcec438901ced0805286f4547875461188a6e8d4a75eae91e50  Caddyfile
dbc84cd52a9c4c912b9340c1228fed58b2143af39a07d0cbd057c6c11e309f73  nginx.conf
cc70846f25d92924505d89817afd8da8027ce407acac52c1725f4161e95e9d01  host.sh
c96278cc7c4de159bef48c17c73df0941e6184d528ea3d96923598264d365f59  verify.py
168e7d55c7dca770aec4d5aeca5094bf025bf6f36cdd16ee0883ac3f51e6ff41  compose.yaml
d6d041af18251c5a10158e06e918b5fcee4afc95522807fd9bf10e15b71a22eb  live.yaml
8e2717efadc713c30b55671fd765baa234d12c3c84e3f57dc3faed5685f5a1f2  ndv-public.service
67c6d0ff29a19da55445825c59b3a426109fbea28a2a0dfb5020a3845a4718f7  ndv-public.timer
9377f488169f8a944fef2b31531b75f36312e0457f26caf5a0eebc6c8f580087  publish.py
HASHES
sed -i 's@root /srv;@root /content/current;@;s@root /previous;@root /content/previous;@' nginx.conf
install -d -m 0755 "$dest"
install -m 0644 ./* "$dest/"
printf '%s\n' "$rev" > "$dest/installed-from"
cd "$dest"
bash host.sh prepare
bash host.sh check
