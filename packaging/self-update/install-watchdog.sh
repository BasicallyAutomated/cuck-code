#!/bin/sh
# install-watchdog.sh: installs (or updates) one instance's watchdog on a THIRD machine, from the runner's host.
# Run as root on the runner's host, after install-runner.sh.
#
#   install-watchdog.sh --instance <name> --host <ssh destination> --runner-host <address> --config <watchdog.json>
#                       [--dir <folder there>] [--project <compose project there>] [--login-user <name>]
#                       [--from <address>]
#
#   --host         the watchdog machine (root, Docker with compose), reached over ssh from here
#   --runner-host  this host's address as the watchdog reaches it (its known_hosts entry is written for it)
#   --config       the watchdog's config (deploy-runner/watchdog/config.ts), with paths as the container sees them:
#                  /config/runner.secret, /state/journal.db, and a rollback of
#                  ssh -i /config/cc_watchdog -o UserKnownHostsFile=/config/known_hosts <user>@<runner-host> <target> {jobId}
#   --login-user   the account on THIS host the key logs in as (default root). A host that refuses root logins over ssh
#                  (PermitRootLogin no) keeps refusing them: the key logs in as this unprivileged system account (made
#                  if missing, no password), and its forced command is `sudo -n` of bin/watchdog-rollback with this
#                  instance's site file, allowed by a sudoers drop-in for exactly that command and nothing else
#   --from         the only address the key is accepted from (`from=` in authorized_keys); default: any
#
# What it does, each step safe to repeat:
#   1. there: the folder (default /root/cc-watchdog, or /root/cc-watchdog-<name> for another instance; 0700) with
#      code/ (the runner's installed code tree), config/ and state/;
#   2. the watchdog secret, copied over ssh stdin from this host's 0600 file (never on a command line, never printed);
#   3. there: an ed25519 key made ON that machine (config/cc_watchdog); here: its public half in root's
#      authorized_keys as a FORCED command (bin/watchdog-rollback --site <this instance's site file>, `restrict`), so
#      the key can run that one script and nothing else; there: this host's host key in config/known_hosts;
#   4. there: compose.yml and .env (the Node base image pinned by the digest it pulls), then `docker compose up -d
#      --build`, and checks the container runs.
# Undo: uninstall-watchdog.sh with the same --instance and --host.
set -eu
CCSU_SCRIPT="install-watchdog"
here="$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)"
# shellcheck source=lib/common.sh
. "$here/lib/common.sh"
NODE_BASE="node:24.21.0-bookworm-slim"
prefix="${CCSU_PREFIX:-}"
opt="$prefix/opt/cc-self-update"
authorized="${CCSU_AUTHORIZED_KEYS:-$prefix/root/.ssh/authorized_keys}"
host_key="${CCSU_HOST_KEY:-/etc/ssh/ssh_host_ed25519_key.pub}"

instance=""
host=""
runner_host=""
config=""
dir=""
project=""
login_user=root
from_addr=""
while [ $# -gt 0 ]; do
  case "$1" in
    --instance) instance="${2:?}"; shift 2 ;;
    --host) host="${2:?}"; shift 2 ;;
    --runner-host) runner_host="${2:?}"; shift 2 ;;
    --config) config="${2:?}"; shift 2 ;;
    --dir) dir="${2:?}"; shift 2 ;;
    --project) project="${2:?}"; shift 2 ;;
    --login-user) login_user="${2:?}"; shift 2 ;;
    --from) from_addr="${2:?}"; shift 2 ;;
    *) CCSU_DIE_CODE=2 ccsu_die "unknown argument: $1" ;;
  esac
done
if [ -z "$instance" ] || [ -z "$host" ] || [ -z "$runner_host" ] || [ -z "$config" ]; then
  CCSU_DIE_CODE=2 ccsu_die "usage: install-watchdog.sh --instance <name> --host <ssh dest> --runner-host <address> --config <watchdog.json>"
fi
case "$instance" in '' | *[!a-z0-9-]*) CCSU_DIE_CODE=2 ccsu_die "bad instance name" ;; esac
[ "$instance" = main ] && suffix="" || suffix="-$instance"
: "${dir:=/root/cc-watchdog$suffix}"
: "${project:=cc-watchdog$suffix}"
case "$login_user" in [a-z]*) ;; *) CCSU_DIE_CODE=2 ccsu_die "bad login user" ;; esac
case "$login_user" in *[!a-z0-9-]*) CCSU_DIE_CODE=2 ccsu_die "bad login user" ;; esac
case "$from_addr" in *[!0-9a-fA-F.:/]*) CCSU_DIE_CODE=2 ccsu_die "--from is an address" ;; esac
for value in "$dir" "$project" "$runner_host" "$host"; do
  case "$value" in *[!A-Za-z0-9@._:/-]*) CCSU_DIE_CODE=2 ccsu_die "refused (only plain names and paths): $value" ;; esac
done
[ "$(id -u)" = 0 ] || [ -n "$prefix" ] || CCSU_DIE_CODE=2 ccsu_die "run as root"
etc="$prefix/etc/cc-self-update/$instance"
if [ ! -f "$etc/site.env" ] || [ ! -f "$etc/watchdog.secret" ]; then
  ccsu_die "install-runner.sh --instance $instance first"
fi
[ -f "$config" ] || ccsu_die "no watchdog config at $config"
ccsu_load_site "$etc/site.env"
remote() { ssh -o BatchMode=yes "$host" "$@"; }

# The config parses with the watchdog's own parser before anything changes there.
"$opt/node/bin/node" --input-type=module -e '
  const [configTs, file] = process.argv.slice(1);
  const { loadWatchdogConfig } = await import(configTs);
  loadWatchdogConfig(file);
' "$opt/current/deploy-runner/watchdog/config.ts" "$config" || ccsu_die "the watchdog config does not load"

remote "command -v docker >/dev/null && docker compose version >/dev/null && command -v ssh-keygen >/dev/null" ||
  ccsu_die "$host needs Docker with compose, and ssh-keygen"

# 1. Folders and code.
remote "umask 077 && mkdir -p '$dir/config' '$dir/state'"
tar -C "$opt/current" -cf - package.json deploy-runner runner/src/strict.ts |
  remote "umask 022 && rm -rf '$dir/code.new' && mkdir -p '$dir/code.new' && tar -xf - -C '$dir/code.new' && rm -rf '$dir/code' && mv '$dir/code.new' '$dir/code'"
echo "code      $host:$dir/code"

# 2. Config and the secret, over stdin.
remote "umask 077 && cat > '$dir/config/watchdog.json'" <"$config"
remote "umask 077 && cat > '$dir/config/runner.secret' && chmod 0600 '$dir/config/runner.secret'" <"$etc/watchdog.secret"
echo "secret    $host:$dir/config/runner.secret ($(sha256sum "$etc/watchdog.secret" | cut -c1-12))"

# 3. The key, made there; its forced command here; this host's key there.
remote "test -f '$dir/config/cc_watchdog' || ssh-keygen -q -t ed25519 -N '' -C 'cc-watchdog$suffix' -f '$dir/config/cc_watchdog'"
pub="$(remote "cat '$dir/config/cc_watchdog.pub'" | awk '$1 == "ssh-ed25519" && $2 ~ /^[A-Za-z0-9+\/=]+$/ { print $1, $2; exit }')"
[ -n "$pub" ] || ccsu_die "the key made on $host is not an ed25519 public key"
marker="cc-watchdog-rollback$suffix"
rollback="$opt/current/packaging/self-update/bin/watchdog-rollback --site /etc/cc-self-update/$instance/site.env"
options="restrict"
[ -z "$from_addr" ] || options="from=\"$from_addr\",$options"
if [ "$login_user" = root ]; then
  line="command=\"$rollback\",$options $pub $marker"
else
  # An unprivileged account whose one command is sudo of the rollback: root's own ssh policy stays as it is.
  if ! id "$login_user" >/dev/null 2>&1; then
    [ -z "$prefix" ] || ccsu_die "no account $login_user"
    useradd --system --create-home --shell /bin/sh "$login_user"
  fi
  [ -n "$prefix" ] || usermod -p '*' "$login_user"
  home="$(getent passwd "$login_user" | cut -d: -f6)"
  if [ -z "$home" ] || [ "$home" = / ]; then ccsu_die "account $login_user has no home folder"; fi
  authorized="${CCSU_AUTHORIZED_KEYS:-$prefix$home/.ssh/authorized_keys}"
  sudoers="${CCSU_SUDOERS_DIR:-$prefix/etc/sudoers.d}/cc-watchdog$suffix"
  {
    printf '# Written by install-watchdog.sh: the watchdog key (%s) may run the rollback of instance %s, nothing else.\n' \
      "$login_user" "$instance"
    printf 'Defaults!%s env_keep += "SSH_ORIGINAL_COMMAND"\n' "$opt/current/packaging/self-update/bin/watchdog-rollback"
    printf '%s ALL=(root) NOPASSWD: %s\n' "$login_user" "$rollback"
  } >"$sudoers.new"
  chmod 0440 "$sudoers.new"
  if [ -z "$prefix" ]; then
    visudo -cqf "$sudoers.new" || { rm -f -- "$sudoers.new"; ccsu_die "the sudoers drop-in does not check; nothing changed"; }
  fi
  mv -- "$sudoers.new" "$sudoers"
  echo "sudoers   $sudoers ($login_user may run the rollback of $instance only)"
  line="command=\"sudo -n $rollback\",$options $pub $marker"
fi
mkdir -p "$(dirname -- "$authorized")"
chmod 0700 "$(dirname -- "$authorized")"
touch "$authorized"
{ grep -v " $marker\$" "$authorized" || true; printf '%s\n' "$line"; } >"$authorized.new"
chmod 0600 "$authorized.new"
mv -- "$authorized.new" "$authorized"
if [ "$login_user" != root ] && [ -z "$prefix" ]; then
  chown -R "$login_user:" "$(dirname -- "$authorized")"
fi
echo "key       its public half is in $authorized, forced to bin/watchdog-rollback only"
[ -f "$host_key" ] || ccsu_die "no host key at $host_key"
printf '%s %s\n' "$runner_host" "$(cut -d' ' -f1,2 <"$host_key")" |
  remote "umask 077 && cat > '$dir/config/known_hosts'"

# 4. compose, pinned base, up.
digest="$(remote "docker pull -q '$NODE_BASE' >/dev/null && docker image inspect -f '{{index .RepoDigests 0}}' '$NODE_BASE'")"
case "$digest" in *@sha256:*) ;; *) ccsu_die "could not pin $NODE_BASE by digest" ;; esac
remote "cat > '$dir/compose.yml'" <"$here/watchdog/compose.yml"
printf 'CCSU_WATCHDOG_BASE=%s\nCCSU_WATCHDOG_PROJECT=%s\n' "$digest" "$project" | remote "cat > '$dir/.env'"
remote "cd '$dir' && docker compose up -d --build --remove-orphans >/dev/null"
running="$(remote "docker inspect -f '{{.State.Running}}' '$project'" 2>/dev/null || true)"
[ "$running" = true ] || ccsu_die "the watchdog container $project is not running on $host"
echo "watchdog  $project on $host ($digest)"
