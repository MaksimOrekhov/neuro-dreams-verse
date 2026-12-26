#!/bin/bash
# Linux host only. Choose a new directory outside the checkout for each generation.
set -euo pipefail
umask 077
[[ $EUID == 0 && $# == 1 && $1 == /* ]] || { echo 'Run as root with a new absolute directory' >&2; exit 2; }
checkout=$(realpath "$(dirname "$0")/..")
target=$(realpath -m "$1")
[[ $target != "$checkout" && $target != "$checkout/"* ]] || { echo 'Keep credentials outside the checkout' >&2; exit 2; }
mkdir -m 0700 -- "$1"
for role in owner migrator runtime; do
  openssl rand -hex 32 > "$1/$role"
  chgrp 19040 "$1/$role"
  chmod 0440 "$1/$role"
done
