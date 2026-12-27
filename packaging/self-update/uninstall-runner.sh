#!/bin/sh
# uninstall-runner.sh --instance <name> [--purge]
#
# Stops and removes one instance's runner (install-runner.sh undone). It keeps the journal, the ship log, the
# snapshots and the secrets unless --purge; with --purge it also removes the app's copy of the secret and, when no
# other instance is left, the BuildKit builder, the units and the installed code and Node. It never touches the
# compose project, its images or its data.
set -eu
CCSU_SCRIPT="uninstall-runner"
here="$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)"
# shellcheck source=lib/common.sh
. "$here/lib/common.sh"
prefix="${CCSU_PREFIX:-}"
opt="$prefix/opt/cc-self-update"
units="$prefix/etc/systemd/system"
instance=""
purge=0
while [ $# -gt 0 ]; do
  case "$1" in
    --instance) instance="${2:?}"; shift 2 ;;
    --purge) purge=1; shift ;;
    *) CCSU_DIE_CODE=2 ccsu_die "unknown argument: $1" ;;
  esac
done
case "$instance" in '' | *[!a-z0-9-]*) CCSU_DIE_CODE=2 ccsu_die "usage: uninstall-runner.sh --instance <name> [--purge]" ;; esac
[ "$(id -u)" = 0 ] || [ -n "$prefix" ] || CCSU_DIE_CODE=2 ccsu_die "run as root"
etc="$prefix/etc/cc-self-update/$instance"
[ -d "$etc" ] || ccsu_die "no instance $instance ($etc)"

if [ -z "$prefix" ]; then
  systemctl disable --now "cc-deploy-runner@$instance.service" >/dev/null 2>&1 || true
fi
rm -f -- "$units/cc-deploy-runner@$instance.service.d/paths.conf"
rmdir -- "$units/cc-deploy-runner@$instance.service.d" 2>/dev/null || true
echo "stopped and removed cc-deploy-runner@$instance"

if [ "$purge" = 1 ]; then
  ccsu_load_site "$etc/site.env"
  rm -f -- "$CCSU_APP_SECRET_COPY"
  rm -r -- "$CCSU_STATE_DIR"
  rm -r -- "$etc"
  echo "purged its journal, snapshots, secrets and the app's copy of the secret"
  others="$(find "$prefix/etc/cc-self-update" -mindepth 1 -maxdepth 1 -type d 2>/dev/null | wc -l)"
  if [ "$others" -eq 0 ]; then
    DOCKER_CONFIG="$CCSU_DOCKER_CONFIG" docker buildx rm "$CCSU_BUILDER" >/dev/null 2>&1 || true
    rm -f -- "$units/cc-deploy-runner@.service" "$units/cc-build.slice"
    rm -r -- "$opt"
    echo "no instance is left: removed the builder, the units, the code and Node"
  fi
else
  echo "kept $etc (secrets, config) and its state folder; --purge removes them"
fi
[ -n "$prefix" ] || systemctl daemon-reload
