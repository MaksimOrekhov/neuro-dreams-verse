#!/bin/bash
# Manual operator commands only. The timer never calls this script.
set -euo pipefail
[[ $EUID = 0 && $(uname -m) = x86_64 ]]
cd /opt/ndv-public
umask 022
state=/var/lib/ndv-public
tls=/var/lib/ndv-tls
fw=/etc/nftables.conf
probe() { docker compose -p ndv-public-probe -f compose.yaml "$@"; }
live() { docker compose -p ndv-public-live -f compose.yaml -f live.yaml "$@"; }
release() { runuser -u ndvpublic -- /usr/bin/python3 -IB "$PWD/publish.py" "$@"; }
verify() { /usr/bin/python3 -IB verify.py "$1"; }
idle() {
  test -z "$(ss -H -ltn '( sport = :80 or sport = :443 )')"
  test -z "$(docker ps -q --filter publish=80 --filter publish=443)"
}
prepare() {
  idle
  systemctl is-active --quiet docker
  cmp "$fw" /root/ndv039/ndv.nft
  nft list table inet ndv >/dev/null
  if ! getent passwd ndvpublic >/dev/null; then
    useradd --system --user-group --home-dir "$state" --no-create-home --shell /usr/sbin/nologin ndvpublic
  fi
  [[ $(id -Gn ndvpublic) == ndvpublic && $(id -u ndvpublic) != 0 ]]
  [[ $(getent passwd ndvpublic | cut -d: -f6,7) = "$state:/usr/sbin/nologin" ]]
  ! getent passwd 19041 >/dev/null || return 1
  install -d -o ndvpublic -g ndvpublic -m 0755 "$state"
  install -d -m 0700 "$tls" "$tls"/{probe,live}
  install -d -m 0700 -o 19041 -g 19041 "$tls"/{probe,live}/{data,config}
  nginx=nginx:1.30.9-alpine
  caddy=$(awk '$1=="image:" && $2 ~ /^caddy:/ {print $2}' compose.yaml)
  docker pull -q "$nginx"
  docker pull -q "$caddy"
  # Compare every nginx layer to the base of the reviewed production image.
  layers=$(docker image inspect "$nginx" --format '{{json .RootFS.Layers}}' |
    python3 -I -c 'import json,sys,hashlib;print(hashlib.sha256("".join(x+"\n" for x in json.load(sys.stdin)).encode()).hexdigest())')
  [[ $layers = 53496edf681463ea5db8b2e8eaeef1338c1b5fe6a2046c5c547f909b499b1dad ]]
  ref=$(docker image inspect "$nginx" --format '{{index .RepoDigests 0}}')
  [[ $ref =~ ^(docker.io/library/)?nginx@sha256:[a-f0-9]{64}$ ]]
  printf 'WEB_IMAGE=%s\n' "$ref" > .env
  tmp=$(docker create "$caddy")
  trap 'docker rm -v "$tmp" >/dev/null' EXIT
  docker cp "$tmp:/usr/bin/caddy" caddy.bin
  echo 'a563843e11cbce39c557bd429ebb787d56f49d51d9bbb3292cd9b36b37a60cdf  caddy.bin' | sha256sum -c -
  install -m 0555 caddy.bin ndv-edge
  rm caddy.bin
  docker rm -v "$tmp" >/dev/null
  trap - EXIT
  probe config -q
  live config -q
  install -m 0644 ndv-public.{service,timer} /etc/systemd/system/
  systemctl daemon-reload
  ip -4 -o addr show dev eth0 scope global
}
check() {
  idle
  if [[ ! -L "$state/current" ]]; then release bootstrap; fi
  probe up -d --wait --no-build --pull never
  verify probe
  ca="$tls/probe/data/caddy/pki/authorities/local/root.crt"
  before=$(sha256sum "$ca")
  probe restart caddy
  probe up -d --wait --no-build --pull never
  [[ $(sha256sum "$ca") = "$before" ]]
  verify probe
  probe down
  readlink "$state/current" > checked
  echo 'Private checks passed. DNS and firewall unchanged.'
}
open_web() {
  idle
  [[ $(readlink "$state/current") = "$(cat checked)" ]]
  cmp "$fw" /root/ndv039/ndv.nft
  grep -Eq '^ *destroy table inet ndv *$' "$fw"
  ! grep -Eq 'flush|include' "$fw" || return 1
  [[ $(grep -Ec '^ *iifname "eth0" drop *$' "$fw") = 1 ]]
  # Only the two Docker DNAT mappings, on the dedicated bridge and IPv4.
  # No INPUT exception, so a process on the host cannot inherit these ports.
  sed '/^ *iifname "eth0" drop *$/i\
  iifname "eth0" oifname "ndv-web" meta nfproto ipv4 ct status dnat tcp dport 80 ct original proto-dst 80 accept\
  iifname "eth0" oifname "ndv-web" meta nfproto ipv4 ct status dnat tcp dport 443 ct original proto-dst 443 accept' "$fw" > web.nft
  nft -c -f web.nft
  install -m 0600 "$fw" /root/ndv-public-before.nft
  nft -f web.nft
  install -m 0600 web.nft "$fw"
  nft list table inet ndv
}
case "$1" in
  prepare) prepare ;;
  check) check ;;
  open) open_web ;;
  live)
    cmp "$fw" web.nft
    [[ $(readlink "$state/current") = "$(cat checked)" ]]
    live up -d --wait --no-build --pull never
    live ps ;;
  verify) verify live ;;
  enable)
    verify live
    systemctl start ndv-public.service
    systemctl enable --now ndv-public.timer
    systemctl list-timers ndv-public.timer --no-pager ;;
  rollback)
    systemctl disable --now ndv-public.timer
    release rollback
    verify live ;;
  close)
    cmp "$fw" web.nft
    cmp /root/ndv-public-before.nft /root/ndv039/ndv.nft
    nft -c -f /root/ndv-public-before.nft
    systemctl disable --now ndv-public.timer
    live down
    nft -f /root/ndv-public-before.nft
    install -m 0600 /root/ndv-public-before.nft "$fw" ;;
  *) exit 2 ;;
esac
