#!/bin/bash
set -euo pipefail
umask 077
[[ $VPS_HOST =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]+$ && $VPS_PIN =~ ^ssh-ed25519\ [A-Za-z0-9+/]+=*$ ]]
d=$(mktemp -d)
trap 'rm -f -- "$d/key" "$d/known"; rmdir "$d"' EXIT
printf '%s\n' "$VPS_KEY" > "$d/key"
unset VPS_KEY
printf 'ndv-vps %s\n' "$VPS_PIN" > "$d/known"
request() {
  ssh -F /dev/null -T -a -x -i "$d/key" -o BatchMode=yes -o IdentitiesOnly=yes \
    -o HostKeyAlias=ndv-vps -o StrictHostKeyChecking=yes -o GlobalKnownHostsFile=/dev/null \
    -o UserKnownHostsFile="$d/known" -o ConnectTimeout=15 -o ServerAliveInterval=20 \
    "ndv-deploy@$VPS_HOST" "$1"
}
case "$MODE" in
  deploy|rollback)
    if [[ $EXPECTED == auto && $GITHUB_EVENT_NAME == workflow_run ]]; then
      EXPECTED=$(request status | jq -er .active)
    fi
    [[ $EXPECTED =~ ^[a-f0-9]{40}$ && $TARGET =~ ^[a-f0-9]{40}$ ]]
    result=$(request "$MODE $TARGET $EXPECTED")
    ;;
  status) result=$(request status) ;;
  *) exit 2 ;;
esac
jq -ce '{active,previous,pending,result} | with_entries(select(.value != null)) | select(all(.[];test("^([a-f0-9]{40}|migrate|switch|restore|committed|recovered|unchanged)$")))' <<<"$result" > operation.json
cat operation.json >> "$GITHUB_STEP_SUMMARY"
