#!/bin/bash
set -euo pipefail
[[ $# == 0 ]]
printf '%s\n' "$SSH_ORIGINAL_COMMAND" | /usr/bin/sudo -n /usr/local/sbin/ndv-operation
