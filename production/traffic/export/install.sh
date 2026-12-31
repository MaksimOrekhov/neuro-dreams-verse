#!/bin/bash
set -euo pipefail
umask 077
test "$(id -u)" = 0
test -s /var/lib/ndv-traffic/counts.json
test -d /usr/local/lib
for dest in /etc/ndv-export.token /usr/local/lib/ndv-export.py /etc/systemd/system/ndv-export.{service,timer}; do
  if test -e "$dest" || test -L "$dest"; then
    echo "Already exists: $dest" >&2
    exit 1
  fi
done
systemd-analyze verify "$PWD/ndv-export.service" "$PWD/ndv-export.timer"
token=$(cat)
[[ "$token" =~ ^phc_[a-zA-Z0-9_-]{20,100}$ ]]
printf '%s\n' "$token" > /etc/ndv-export.token
unset token
install -m 0644 export.py /usr/local/lib/ndv-export.py
install -m 0644 ndv-export.service ndv-export.timer /etc/systemd/system/
systemctl daemon-reload
systemctl start ndv-export.service
systemctl enable --now ndv-export.timer
