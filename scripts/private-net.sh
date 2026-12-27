#!/usr/bin/env bash
# Runs a command in a private network namespace that holds only a loopback interface, as the calling user.
#
#   bash scripts/private-net.sh <command> [args...]
#
# Why: a host Chromium sees each network interface that appears or goes on the machine as a network change, and
# then fails every request in flight with net::ERR_NETWORK_CHANGED. A Docker container starting or stopping adds or
# removes a veth interface, and on a shared rig (the Linux build host, or the CI VM beside an e2e-cross container) that happens all the
# time: at b9284316 and e30258d4 the e2e-chromium shards lost 60 to 95 route-chunk requests a test that way, a failed
# lazy import put the error boundary up, and the tests failed. Inside its own namespace the browser sees no other
# interface, so nothing changes under it. The e2e suite needs no network beyond loopback: the Playwright image runs it
# with `--network none` (docker/playwright/run.sh).
#
# How: `unshare -rn` makes a user and a network namespace (root inside, so it can bring `lo` up), and a second user
# namespace maps the caller's own uid and gid back, so the command does not run as root (Chromium refuses root
# without --no-sandbox). A rig with no unprivileged user namespaces (Ubuntu's AppArmor restriction, the WSL rig) runs the
# command on the host network instead and says so; the WSL rig has no Docker, so nothing changes under it there either.
set -euo pipefail

if [[ $# -eq 0 ]]; then
  echo 'usage: private-net.sh <command> [args...]' >&2
  exit 2
fi

if unshare -rn true 2>/dev/null && command -v ip >/dev/null; then
  # shellcheck disable=SC2016 # expanded by the inner bash
  exec unshare -rn bash -c 'ip link set lo up && exec unshare --user --map-user="$1" --map-group="$2" -- "${@:3}"' \
    private-net "$(id -u)" "$(id -g)" "$@"
fi
echo 'private-net: no unprivileged user namespaces (or no ip command) on this rig; running on the host network' >&2
exec "$@"
