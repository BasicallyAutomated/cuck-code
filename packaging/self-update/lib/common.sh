# shellcheck shell=sh
# The shared part of the self-update scripts (packaging/self-update/bin/*), sourced, never run.
#
# Every owner value comes from the site file (site.env.example beside this folder): KEY=VALUE lines, a value is
# everything after the first `=` (one pair of surrounding double quotes is removed), `#` starts a comment line. It is
# READ, never sourced: a line that is not `CCSU_<NAME>=…` stops the script, so the file can name paths with spaces
# and can never run code.
#
# The site file is named by `--site <file>` (the first arguments) or CCSU_SITE.

ccsu_say() { printf '%s %s\n' "${CCSU_SCRIPT:-self-update}:" "$*" >&2; }
ccsu_die() {
  ccsu_say "$*"
  exit "${CCSU_DIE_CODE:-1}"
}

# ccsu_load_site <file>: exports every CCSU_ key of the site file.
ccsu_load_site() {
  ccsu_site_file="$1"
  [ -n "$ccsu_site_file" ] || CCSU_DIE_CODE=2 ccsu_die "no site file (--site <file> or CCSU_SITE)"
  [ -f "$ccsu_site_file" ] || CCSU_DIE_CODE=2 ccsu_die "no site file at $ccsu_site_file"
  # The scripts this one runs (bin/restore from bin/watchdog-rollback) read the same file.
  CCSU_SITE="$ccsu_site_file"
  export CCSU_SITE
  ccsu_line_no=0
  while IFS= read -r ccsu_line || [ -n "$ccsu_line" ]; do
    ccsu_line_no=$((ccsu_line_no + 1))
    case "$ccsu_line" in '' | '#'*) continue ;; esac
    ccsu_key="${ccsu_line%%=*}"
    ccsu_value="${ccsu_line#*=}"
    case "$ccsu_key" in
      CCSU_[A-Z]*) ;;
      *) CCSU_DIE_CODE=2 ccsu_die "$ccsu_site_file:$ccsu_line_no: not a CCSU_<NAME>=value line" ;;
    esac
    case "$ccsu_key" in *[!A-Z0-9_]*) CCSU_DIE_CODE=2 ccsu_die "$ccsu_site_file:$ccsu_line_no: bad key" ;; esac
    [ "$ccsu_key" != "$ccsu_line" ] || CCSU_DIE_CODE=2 ccsu_die "$ccsu_site_file:$ccsu_line_no: no '='"
    case "$ccsu_value" in \"*\") ccsu_value="${ccsu_value#\"}" ccsu_value="${ccsu_value%\"}" ;; esac
    export "$ccsu_key=$ccsu_value"
  done <"$ccsu_site_file"
  ccsu_defaults
}

# The defaults for what a site file may leave out. Nothing here names a host, a person or a path of anyone's.
ccsu_defaults() {
  : "${CCSU_BRANCH:=main}"
  : "${CCSU_SERVICE:=serve}"
  : "${CCSU_DATA_OWNER:=10001:10001}"
  : "${CCSU_BUILDER:=cc-self}"
  : "${CCSU_SLICE:=cc-build.slice}"
  : "${CCSU_KEEP:=5}"
  : "${CCSU_STOP_TIMEOUT:=180}"
  : "${CCSU_SNAPSHOT_EXCLUDE:=projects:logs}"
  : "${CCSU_SNAPSHOT_KEEP:=2}"
  : "${CCSU_SNAPSHOT_RESERVE_KB:=5242880}"
  : "${CCSU_PROTECTED:=self-deploy.json:deploys.json}"
  : "${CCSU_PRESSURE_MAX:=10}"
  : "${CCSU_PSI_FILE:=/proc/pressure/memory}"
  : "${CCSU_NODE:=/opt/cc-self-update/node/bin/node}"
  : "${CCSU_DOCKERFILE:=docker/serve/Dockerfile}"
  : "${CCSU_PLATFORM:=linux/amd64}"
  : "${CCSU_BUILDKIT_KEEP:=8GB}"
  if [ -z "${CCSU_MIRROR:-}" ] && [ -n "${CCSU_STATE_DIR:-}" ]; then CCSU_MIRROR="$CCSU_STATE_DIR/mirror.git"; fi
  export CCSU_BRANCH CCSU_SERVICE CCSU_DATA_OWNER CCSU_BUILDER CCSU_SLICE CCSU_KEEP CCSU_STOP_TIMEOUT \
    CCSU_SNAPSHOT_EXCLUDE CCSU_SNAPSHOT_KEEP CCSU_SNAPSHOT_RESERVE_KB CCSU_PROTECTED CCSU_PRESSURE_MAX CCSU_PSI_FILE CCSU_NODE CCSU_DOCKERFILE CCSU_PLATFORM \
    CCSU_BUILDKIT_KEEP
  [ -z "${CCSU_MIRROR:-}" ] || export CCSU_MIRROR
  # buildx keeps its builders in the Docker config folder: every script (and the runner's service) must name the same
  # one, or `--builder cc-self` is not found.
  if [ -n "${CCSU_DOCKER_CONFIG:-}" ]; then
    DOCKER_CONFIG="$CCSU_DOCKER_CONFIG"
    export DOCKER_CONFIG
  fi
}

# ccsu_need KEY...: stops when a key the script needs is missing from the site file.
ccsu_need() {
  for ccsu_k in "$@"; do
    eval "ccsu_v=\${$ccsu_k:-}"
    # shellcheck disable=SC2154 # set by the eval above
    [ -n "$ccsu_v" ] || CCSU_DIE_CODE=2 ccsu_die "the site file does not set $ccsu_k"
  done
}

# ccsu_parse_site "$@": takes `--site <file>` off the front and loads it.
# Usage in a script:   ccsu_parse_site "$@"; shift "$CCSU_SHIFT"
# shellcheck disable=SC2034 # CCSU_SHIFT is read by the script that sourced this file
ccsu_parse_site() {
  CCSU_SHIFT=0
  if [ "${1:-}" = "--site" ]; then
    [ -n "${2:-}" ] || CCSU_DIE_CODE=2 ccsu_die "--site needs a file"
    CCSU_SITE="$2"
    CCSU_SHIFT=2
  fi
  ccsu_load_site "${CCSU_SITE:-}"
}

# The compose project, as the runner brings it up (`docker compose -p <project> -f <file>…`), from its own folder.
# CCSU_COMPOSE_FILES is a `:` list of files, each absolute or relative to CCSU_COMPOSE_DIR.
ccsu_compose() {
  ccsu_need CCSU_COMPOSE_PROJECT CCSU_COMPOSE_DIR CCSU_COMPOSE_FILES
  (
    cd "$CCSU_COMPOSE_DIR" || exit 1
    ccsu_n=$#
    ccsu_ifs="$IFS"
    IFS=:
    set -f
    # Split on ':' only (a path may hold spaces), never glob.
    for ccsu_f in $CCSU_COMPOSE_FILES; do set -- "$@" -f "$ccsu_f"; done
    set +f
    IFS="$ccsu_ifs"
    # The caller's arguments go behind the -f pairs.
    ccsu_i=0
    while [ "$ccsu_i" -lt "$ccsu_n" ]; do
      ccsu_a="$1"
      shift
      set -- "$@" "$ccsu_a"
      ccsu_i=$((ccsu_i + 1))
    done
    exec docker compose -p "$CCSU_COMPOSE_PROJECT" "$@"
  )
}

# ccsu_capped CMD…: runs a host-side command (git archive, tar, rm, prune) in the build slice at the lowest CPU and
# IO priority, waiting for it, with its output on ours. The heavy part of a build (buildkitd and every RUN) is capped
# by the builder container itself (install-runner.sh), because the default builder runs inside dockerd's cgroup.
ccsu_capped() {
  systemd-run --quiet --collect --wait --pipe --slice="$CCSU_SLICE" -p Nice=19 -p IOSchedulingClass=idle -- "$@"
}

# ccsu_with_target_lock CMD…: runs CMD holding the target lock (CCSU_LOCK), shared with the watchdog's rollback and
# the runner. A caller that already holds it says so with CCSU_LOCK_HELD=1 (bin/locked sets it), so a script run
# under the lock never waits on itself. Waits up to CCSU_LOCK_WAIT seconds (default 900), then exits 75.
# The runner's own steps under its targetLock arrive with CC_DEPLOY_LOCK_HELD=<that lock's file>
# (deploy-runner/src/engine.ts): held, when it is this site's lock.
ccsu_lock_held() {
  [ "${CCSU_LOCK_HELD:-}" = 1 ] && return 0
  [ -n "${CC_DEPLOY_LOCK_HELD:-}" ] && [ -n "${CCSU_LOCK:-}" ] && [ "$CC_DEPLOY_LOCK_HELD" = "$CCSU_LOCK" ]
}

ccsu_with_target_lock() {
  if ccsu_lock_held; then
    "$@"
    return
  fi
  ccsu_need CCSU_LOCK
  CCSU_LOCK_HELD=1 flock -E 75 -w "${CCSU_LOCK_WAIT:-900}" "$CCSU_LOCK" "$@"
}

# ccsu_list_has <colon list> <word>
ccsu_list_has() {
  case ":$1:" in *":$2:"*) return 0 ;; *) return 1 ;; esac
}

# The canonical repository is the one folder an agent in the container can write (it is bound in at /data/projects),
# and a repository's own config runs commands: a filter driver during `git archive`, diff.external, gpg.program,
# core.fsmonitor. So root never runs git in it. Two halves:
#   - ccsu_unprivileged_git: the only git that touches CCSU_REPO, run as CCSU_GIT_USER (default CCSU_DATA_OWNER, the
#     container's own user: it can do nothing an agent cannot already do) in a boxed transient unit: no network, a
#     read-only system, no capabilities, killed whole when it ends. It only ever writes a bundle to its stdout;
#   - ccsu_mirror_git: every other git (rev-parse, merge-base, log, diff, archive), as root, on CCSU_MIRROR, a bare
#     repository root made and owns, filled with `bundle unbundle` (lib/git-clean: no config but its own, no
#     attributes file, no hooks, no transport). A commit is content-addressed, so the tree the mirror holds for a
#     commit id is that commit's tree, whatever the source repository's config said.
# shellcheck disable=SC2154 # `here` (the sourcing script's folder) and an earlier ccsu_lib are the caller's
ccsu_lib="${ccsu_lib:-${here:-.}/../lib}"

# ccsu_mirror_git ARGS…: git on the root-owned mirror.
ccsu_mirror_git() {
  ccsu_mirror_ready
  "$ccsu_lib/git-clean" --git-dir="$CCSU_MIRROR" "$@"
}

# ccsu_mirror_ready: makes the mirror on first use, and refuses one that is not root's own (this user's) and private.
ccsu_mirror_ready() {
  ccsu_need CCSU_MIRROR
  ccsu_safe_dir "CCSU_MIRROR" "$CCSU_MIRROR"
  if [ -n "${CCSU_REPO:-}" ]; then
    case "$CCSU_MIRROR/" in "$CCSU_REPO"/*) CCSU_DIE_CODE=2 ccsu_die "the mirror cannot be inside the canonical repository" ;; esac
  fi
  if [ ! -d "$CCSU_MIRROR" ]; then
    mkdir -p -- "$(dirname -- "$CCSU_MIRROR")"
    (umask 077 && "$ccsu_lib/git-clean" init --quiet --bare --template= "$CCSU_MIRROR") ||
      ccsu_die "cannot make the mirror at $CCSU_MIRROR"
    for ccsu_kv in "gc.auto 0" "gc.autoDetach false" "transfer.fsckObjects true" "fetch.fsckObjects true" \
      "receive.fsckObjects true" "core.logAllRefUpdates false"; do
      # shellcheck disable=SC2086 # two words on purpose
      "$ccsu_lib/git-clean" --git-dir="$CCSU_MIRROR" config $ccsu_kv
    done
  fi
  ccsu_me="$(id -u)"
  for ccsu_p in "$CCSU_MIRROR" "$CCSU_MIRROR/config" "$CCSU_MIRROR/objects" "$CCSU_MIRROR/refs"; do
    if [ ! -e "$ccsu_p" ] || [ -L "$ccsu_p" ]; then ccsu_die "the mirror at $CCSU_MIRROR is not a plain repository ($ccsu_p)"; fi
    [ "$(stat -c %u -- "$ccsu_p")" = "$ccsu_me" ] || ccsu_die "the mirror at $CCSU_MIRROR is not owned by uid $ccsu_me"
    case "$(stat -c %A -- "$ccsu_p")" in
      ?????w???? | ????????w?) ccsu_die "the mirror at $CCSU_MIRROR is writable by others ($ccsu_p)" ;;
    esac
  done
}

# ccsu_unprivileged_git ARGS…: git in CCSU_REPO as CCSU_GIT_USER, boxed (see above). Its output is data, never trusted:
# whatever it prints is checked by root (a bundle is verified and unbundled into the mirror, a commit id is matched).
ccsu_unprivileged_git() {
  ccsu_need CCSU_REPO
  ccsu_user="${CCSU_GIT_USER:-$CCSU_DATA_OWNER}"
  case "$ccsu_user" in *[!0-9a-z_:-]* | '' | :* | *:) CCSU_DIE_CODE=2 ccsu_die "CCSU_GIT_USER must be <user>:<group>" ;; esac
  case "$ccsu_user" in 0:* | root:*) CCSU_DIE_CODE=2 ccsu_die "CCSU_GIT_USER cannot be root" ;; esac
  systemd-run --quiet --collect --wait --pipe --slice="$CCSU_SLICE" \
    -p "User=${ccsu_user%%:*}" -p "Group=${ccsu_user#*:}" -p NoNewPrivileges=yes -p PrivateNetwork=yes \
    -p PrivateTmp=yes -p ProtectSystem=strict -p ProtectHome=read-only -p CapabilityBoundingSet= \
    -p RestrictSUIDSGID=yes -p RuntimeMaxSec=1800 -p Nice=19 -p IOSchedulingClass=idle -- \
    env -i PATH="${PATH:-/usr/bin:/bin}" LC_ALL=C HOME=/nonexistent GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null \
    GIT_TERMINAL_PROMPT=0 git -c "safe.directory=$CCSU_REPO" -C "$CCSU_REPO" "$@"
}

# ccsu_mirror_sync [<branch>]: brings the mirror's refs/heads/<branch> (default CCSU_BRANCH) to the canonical
# repository's, through a bundle the unprivileged git writes and root verifies and unbundles. Nothing new: no bundle.
# One sync at a time (a plan-check and a build may both sync): the body runs in a subshell holding the mirror's lock,
# so the lock is never inherited by what the caller runs afterwards (a build).
ccsu_mirror_sync() {
  ccsu_branch="${1:-$CCSU_BRANCH}"
  case "$ccsu_branch" in '' | -* | *[!A-Za-z0-9._/-]* | *..*) CCSU_DIE_CODE=2 ccsu_die "not a branch name: $ccsu_branch" ;; esac
  ccsu_mirror_ready
  (
    flock -w "${CCSU_MIRROR_LOCK_WAIT:-600}" 9 || CCSU_DIE_CODE=75 ccsu_die "the mirror stayed busy"
    ccsu_mirror_sync_locked
  ) 9>"$CCSU_MIRROR.lock" || exit $?
}

ccsu_mirror_sync_locked() {
  ccsu_ref="refs/heads/$ccsu_branch"
  ccsu_tip="$(ccsu_unprivileged_git rev-parse --verify --quiet "$ccsu_ref^{commit}" 2>/dev/null || true)"
  case "$ccsu_tip" in
    [0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]*) ;;
    *) ccsu_die "the canonical repository has no branch $ccsu_branch" ;;
  esac
  ccsu_have="$("$ccsu_lib/git-clean" --git-dir="$CCSU_MIRROR" rev-parse --verify --quiet "$ccsu_ref" 2>/dev/null || true)"
  [ "$ccsu_tip" != "$ccsu_have" ] || return 0
  ccsu_in="$CCSU_MIRROR.in"
  mkdir -p -- "$ccsu_in"
  chmod 0700 -- "$ccsu_in"
  ccsu_bundle="$ccsu_in/$$.bundle"
  # Only what the mirror lacks when it can (its tip is still in the source), the whole branch otherwise.
  if [ -z "$ccsu_have" ] ||
    ! ccsu_unprivileged_git bundle create --quiet - "$ccsu_ref" "^$ccsu_have" >"$ccsu_bundle" 2>/dev/null; then
    ccsu_unprivileged_git bundle create --quiet - "$ccsu_ref" >"$ccsu_bundle" ||
      { rm -f -- "$ccsu_bundle"; ccsu_die "the canonical repository's $ccsu_branch could not be read"; }
  fi
  if ! ccsu_mirror_git bundle verify --quiet "$ccsu_bundle" >/dev/null 2>&1; then
    rm -f -- "$ccsu_bundle"
    ccsu_die "the bundle of $ccsu_branch does not verify against the mirror: nothing was changed"
  fi
  ccsu_heads="$(ccsu_mirror_git bundle unbundle "$ccsu_bundle" 2>/dev/null)" ||
    { rm -f -- "$ccsu_bundle"; ccsu_die "the bundle of $ccsu_branch could not be unbundled: nothing was changed"; }
  rm -f -- "$ccsu_bundle"
  ccsu_new="$(printf '%s\n' "$ccsu_heads" | sed -n "s|^\([0-9a-f]\{40,64\}\) $ccsu_ref\$|\1|p" | head -n 1)"
  [ -n "$ccsu_new" ] || ccsu_die "the bundle did not carry $ccsu_ref: nothing was changed"
  ccsu_mirror_git cat-file -e "$ccsu_new^{tree}" || ccsu_die "the bundle's $ccsu_branch is incomplete"
  ccsu_mirror_git update-ref "$ccsu_ref" "$ccsu_new"
}

# ccsu_version_of <sha>: the build id a commit deploys as (the runner's version tag).
ccsu_version_of() { printf 'cc-%s' "$(printf '%s' "$1" | cut -c1-12)"; }

# ccsu_relock "$@": re-runs the calling script under the target lock unless it already holds it. Use it right after
# ccsu_parse_site, before anything changes. The site file travels as CCSU_SITE.
ccsu_relock() {
  ccsu_lock_held && return 0
  ccsu_need CCSU_LOCK
  mkdir -p "$(dirname -- "$CCSU_LOCK")"
  CCSU_LOCK_HELD=1 CCSU_SITE="$ccsu_site_file" exec flock -E 75 -w "${CCSU_LOCK_WAIT:-900}" "$CCSU_LOCK" "$0" "$@"
}

# ccsu_entries <dir>: prints every top-level entry of <dir>, dot files included, one per line (a name with a
# newline in it is refused: the data folder never has one).
ccsu_entries() {
  for ccsu_e in "$1"/* "$1"/.[!.]* "$1"/..?*; do
    [ -e "$ccsu_e" ] || [ -L "$ccsu_e" ] || continue
    ccsu_name="${ccsu_e##*/}"
    case "$ccsu_name" in *'
'*) ccsu_die "a name with a newline in $1" ;; esac
    printf '%s\n' "$ccsu_name"
  done
}

# ccsu_safe_dir <what> <dir>: an absolute folder that is not the root and has no `..`.
ccsu_safe_dir() {
  case "$2" in
    / | '' | *'/../'* | *'/..') CCSU_DIE_CODE=2 ccsu_die "$1 must be an absolute folder that is not /: $2" ;;
    /*) ;;
    *) CCSU_DIE_CODE=2 ccsu_die "$1 must be absolute: $2" ;;
  esac
}

# ccsu_manifest <dir>: writes <dir>/manifest.sha256 over every file in it (GNU find/sort/xargs/sha256sum).
ccsu_manifest() {
  (
    cd "$1" || exit 1
    find . -type f ! -path ./manifest.sha256 ! -path ./manifest.sha256.tmp ! -path ./COMPLETE -print0 | sort -z | xargs -0 -r sha256sum
  ) >"$1/manifest.sha256.tmp"
  mv "$1/manifest.sha256.tmp" "$1/manifest.sha256"
}

# ccsu_snapshot_ok <dir>: the snapshot is complete and every file still matches its manifest.
ccsu_snapshot_ok() {
  [ -f "$1/COMPLETE" ] && [ -f "$1/manifest.sha256" ] &&
    (cd "$1" && sha256sum --quiet --strict -c manifest.sha256 >/dev/null 2>&1)
}
