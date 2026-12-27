#!/bin/sh
# uninstall-watchdog.sh --instance <name> --host <ssh destination> [--dir <folder there>] [--project <name>]
#                       [--login-user <name>] [--purge]
#
# install-watchdog.sh undone: the container and its image there, its code, config, key and secret there, and the
# key's forced-command line here (and, with --login-user, its sudoers drop-in; the account itself is kept). Its journal
# (state/) is kept unless --purge.
set -eu
CCSU_SCRIPT="uninstall-watchdog"
here="$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)"
# shellcheck source=lib/common.sh
. "$here/lib/common.sh"
prefix="${CCSU_PREFIX:-}"
authorized="${CCSU_AUTHORIZED_KEYS:-$prefix/root/.ssh/authorized_keys}"
instance=""
host=""
dir=""
project=""
login_user=root
purge=0
while [ $# -gt 0 ]; do
  case "$1" in
    --instance) instance="${2:?}"; shift 2 ;;
    --host) host="${2:?}"; shift 2 ;;
    --dir) dir="${2:?}"; shift 2 ;;
    --project) project="${2:?}"; shift 2 ;;
    --login-user) login_user="${2:?}"; shift 2 ;;
    --purge) purge=1; shift ;;
    *) CCSU_DIE_CODE=2 ccsu_die "unknown argument: $1" ;;
  esac
done
case "$instance" in '' | *[!a-z0-9-]*) CCSU_DIE_CODE=2 ccsu_die "usage: uninstall-watchdog.sh --instance <name> --host <ssh dest>" ;; esac
[ -n "$host" ] || CCSU_DIE_CODE=2 ccsu_die "--host is required"
[ "$instance" = main ] && suffix="" || suffix="-$instance"
: "${dir:=/root/cc-watchdog$suffix}"
: "${project:=cc-watchdog$suffix}"
for value in "$dir" "$project" "$host"; do
  case "$value" in *[!A-Za-z0-9@._:/-]*) CCSU_DIE_CODE=2 ccsu_die "refused (only plain names and paths): $value" ;; esac
done
case "$dir" in / | /root | /root/) CCSU_DIE_CODE=2 ccsu_die "refused: $dir" ;; esac
remote() { ssh -o BatchMode=yes "$host" "$@"; }

remote "if [ -f '$dir/compose.yml' ]; then cd '$dir' && docker compose down --rmi local --remove-orphans >/dev/null; fi"
if [ "$purge" = 1 ]; then
  remote "rm -rf '$dir'"
  echo "removed $host:$dir (journal included)"
else
  remote "rm -rf '$dir/code' '$dir/config' '$dir/compose.yml' '$dir/.env'"
  echo "removed the watchdog's code, config, key and secret on $host; kept its journal ($dir/state)"
fi
marker="cc-watchdog-rollback$suffix"
case "$login_user" in '' | *[!a-z0-9-]*) CCSU_DIE_CODE=2 ccsu_die "bad login user" ;; esac
if [ "$login_user" != root ]; then
  home="$(getent passwd "$login_user" | cut -d: -f6 || true)"
  [ -z "$home" ] || authorized="${CCSU_AUTHORIZED_KEYS:-$prefix$home/.ssh/authorized_keys}"
  sudoers="${CCSU_SUDOERS_DIR:-$prefix/etc/sudoers.d}/cc-watchdog$suffix"
  if [ -f "$sudoers" ]; then
    rm -f -- "$sudoers"
    echo "removed $sudoers"
  fi
fi
if [ -f "$authorized" ]; then
  { grep -v " $marker\$" "$authorized" || true; } >"$authorized.new"
  chmod 0600 "$authorized.new"
  mv -- "$authorized.new" "$authorized"
  echo "removed its forced-command line from $authorized"
fi
