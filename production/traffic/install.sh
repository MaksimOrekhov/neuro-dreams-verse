#!/bin/bash
# Manual operator installation. Run from a reviewed traffic/ directory.
set -euo pipefail
[[ $EUID = 0 ]]
src=$(cd "$(dirname "$0")" && pwd)
cd /opt/ndv-public
web=ndv-public-live-web-1
conf=nginx.conf
backup=nginx.before-traffic
unit=/etc/systemd/system/ndv-traffic
for path in "$backup" traffic.py "$unit.service" "$unit.timer" /var/lib/ndv-traffic; do
  [[ ! -e $path && ! -L $path ]] || { echo "Existing installation: $path"; exit 1; }
done
[[ $(grep -c '^  access_log off;$' "$conf") == 1 ]]
docker exec "$web" grep -Eq '^[^ ]+ /tmp tmpfs [^ ]*size=' /proc/mounts || { echo "Expected bounded tmpfs"; exit 1; }
[[ $(docker exec "$web" date +%z) == +0000 ]]
[[ $(docker inspect --format '{{.State.Health.Status}}' "$web") == healthy ]]
docker exec "$web" nginx -t
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
sed -e "/^  access_log off;$/r $src/traffic.conf" -e '/^  access_log off;$/d' "$conf" > "$tmp/candidate"
# Test in the same container before touching the read-only bind mount.
docker exec -i "$web" sh -ec 'p=$(mktemp); trap "rm -f $p" EXIT; cat > "$p"; nginx -t -c "$p"' < "$tmp/candidate"
cp -p "$conf" "$backup"
rollback() {
  trap - ERR
  set +e
  systemctl disable --now ndv-traffic.timer
  systemctl stop ndv-traffic.service
  cat "$backup" > "$conf"
  docker exec "$web" nginx -t && docker exec "$web" nginx -s reload
  echo "Installation failed. Verify nginx and review the backup and unit files." >&2
  exit 1
}
trap rollback ERR
install -m 0644 "$src/traffic.py" .
install -m 0644 "$src"/ndv-traffic.{service,timer} /etc/systemd/system/
systemctl daemon-reload
systemctl start ndv-traffic.service
cat "$tmp/candidate" > "$conf"
docker exec "$web" nginx -t
docker exec "$web" nginx -s reload
bash host.sh verify
systemctl enable --now ndv-traffic.timer
systemctl is-active --quiet ndv-traffic.timer
systemctl start ndv-traffic.service
python3 -IB traffic.py
