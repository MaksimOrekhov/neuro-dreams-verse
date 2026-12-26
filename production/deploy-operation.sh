#!/bin/bash
set -euo pipefail
[[ $# == 0 && $EUID == 0 ]]
IFS= read -r -n 120 line
[[ $line == status || $line =~ ^(deploy|rollback)\ [a-f0-9]{40}\ [a-f0-9]{40}$ ]]
# Run independently of the SSH channel. systemd owns the worker and journal.
unit="ndv-operation-$(cat /proc/sys/kernel/random/uuid)"
/usr/bin/systemd-run --quiet --wait --unit="$unit" --working-directory=/opt/ndv/control \
  -p StandardOutput="file:/var/lib/ndv/$unit.json" -p StandardError=journal \
  -p UMask=0077 -p RuntimeMaxSec=1800 -p KillMode=control-group \
  /usr/bin/node /opt/ndv/control/scripts/deploy-live.mjs "$line"
/usr/bin/cat "/var/lib/ndv/$unit.json"
