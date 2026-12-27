#!/usr/bin/env bash
# The disposable machine for the destructive verifies (verify-self-deploy, verify-self-upgrade): the scratch VM on the
# hypervisor. Its ssh alias, its VM id and the hypervisor's alias are the RIG_SCRATCH, RIG_SCRATCH_VMID and
# RIG_HYPERVISOR roles (scripts/private-infra-rigs.ts: the environment, else the owner's rig file). Nothing here ever
# runs against a live site, a build host or another VM on the hypervisor.
#
#   scripts/verify/lib/scratch.sh claim <lane>      take the machine (refuses while another lane holds it)
#   scripts/verify/lib/scratch.sh setup             Docker from Debian, this host's compose plugin, the base image
#   scripts/verify/lib/scratch.sh sync <dir>        copy a checkout's tracked files to ~/<basename> (no node_modules)
#   scripts/verify/lib/scratch.sh run <dir> <cmd>…  run a command in the synced copy (as root: Docker needs it)
#   scripts/verify/lib/scratch.sh release           roll the VM back to its `clean` snapshot (drops the claim)
#
# The claim is a file on the VM itself, so a rollback releases it by construction.
set -euo pipefail

RIG_SH=$(node "$(dirname "$0")/../../private-infra-rigs.ts" --sh) || { echo "scratch: cannot resolve the rig names" >&2; exit 2; }
eval "$RIG_SH"
HOST=${CC_SCRATCH_HOST:-$RIG_SCRATCH}
VMID=$RIG_SCRATCH_VMID
HYPERVISOR=$RIG_HYPERVISOR
SNAPSHOT=clean
BASE_IMAGE=${CC_SCRATCH_BASE_IMAGE:-cc-sandbox-node:24}
CLAIM=/var/tmp/$HOST.claim

remote() { ssh -o BatchMode=yes -o ConnectTimeout=15 "$HOST" "$@"; }

case "${1:-}" in
  claim)
    lane=${2:?lane}
    holder=$(remote "cat $CLAIM 2>/dev/null || true")
    if [ -n "$holder" ] && [ "$holder" != "$lane" ]; then
      echo "$HOST is held by $holder" >&2
      exit 75
    fi
    remote "echo $lane | sudo tee $CLAIM >/dev/null"
    echo "claimed $HOST for $lane"
    ;;
  setup)
    remote 'command -v docker >/dev/null || (sudo DEBIAN_FRONTEND=noninteractive apt-get update -qq && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq docker.io rsync >/dev/null)'
    if ! remote 'sudo docker compose version >/dev/null 2>&1'; then
      # The compose plugin is a static binary; Debian 12 ships only the old Python docker-compose.
      remote 'sudo mkdir -p /usr/libexec/docker/cli-plugins'
      scp -q /usr/libexec/docker/cli-plugins/docker-compose "$HOST:/tmp/docker-compose"
      remote 'sudo install -m 0755 /tmp/docker-compose /usr/libexec/docker/cli-plugins/docker-compose && rm /tmp/docker-compose'
    fi
    if ! remote "sudo docker image inspect $BASE_IMAGE >/dev/null 2>&1"; then
      docker save "$BASE_IMAGE" | gzip -1 | remote 'gunzip | sudo docker load -q'
    fi
    remote 'sudo docker version --format "engine {{.Server.Version}}"; sudo docker compose version'
    ;;
  sync)
    dir=${2:?dir}
    name=$(basename "$dir")
    (cd "$dir" && git ls-files -z --cached --others --exclude-standard) |
      rsync -a --from0 --files-from=- --delete-missing-args "$dir/" "$HOST:$name/"
    echo "synced $dir to $HOST:~/$name"
    ;;
  run)
    dir=${2:?dir}
    shift 2
    name=$(basename "$dir")
    remote "cd ~/$name && sudo env PATH=/usr/local/bin:/usr/bin:/bin $(printf '%q ' "$@")"
    ;;
  release)
    [ -n "$VMID" ] || { echo "scratch: RIG_SCRATCH_VMID is not set: no rollback" >&2; exit 2; }
    ssh -o BatchMode=yes "$HYPERVISOR" "qm rollback $VMID $SNAPSHOT"
    ssh -o BatchMode=yes "$HYPERVISOR" "qm start $VMID" >/dev/null 2>&1 || true
    for _ in $(seq 1 60); do
      if remote true 2>/dev/null; then
        echo "$HOST rolled back to $SNAPSHOT and up"
        exit 0
      fi
      sleep 3
    done
    echo "$HOST rolled back but did not answer ssh within 3 minutes" >&2
    exit 1
    ;;
  *)
    sed -n '2,13p' "$0"
    exit 2
    ;;
esac
