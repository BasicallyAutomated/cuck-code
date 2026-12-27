#!/bin/sh
# install-runner.sh: installs (or updates) one self-update instance's deploy runner on THIS host. Run as root.
#
#   install-runner.sh --instance <name> --site <site.env> --runner-config <runner.json> \
#                     --repo <git repository> --commit <commit> [--branch <name>] [--node-tarball <file>] \
#                     [--show-enrolment] [--no-start]
#
# What it does, each step safe to repeat:
#   1. the pinned Node (NODE_VERSION, checked against its pinned SHA-256) in /opt/cc-self-update/node;
#   2. the runner's code at <commit>, which must be on <branch> (default CCSU_BRANCH): the branch is copied out of
#      <repo> into a root-owned mirror first (<state>/runner-code.git, the same bundle path as bin/build: root never
#      runs git in a folder the container can write), then `git archive` of deploy-runner/, runner/src/strict.ts and
#      packaging/self-update/ into /opt/cc-self-update/<commit>, and the `current` link moved to it;
#   3. the site file and the runner config in /etc/cc-self-update/<name>/ (root, 0700), the state folders (0700);
#   4. the secrets, made HERE and never printed: app.secret and watchdog.secret (32 random bytes each, base64) and
#      owner.totp (the status page's authenticator secret, base32), each 0600, plus the app's own copy of app.secret
#      (CCSU_APP_SECRET_COPY, owned by CCSU_DATA_OWNER, 0600). An existing secret is kept. It prints the paths and a
#      short fingerprint of each, to compare copies; --show-enrolment also writes the authenticator's otpauth:// link
#      to the terminal (never to a log, never when the output is not a terminal);
#   5. the units: cc-build.slice and cc-deploy-runner@.service, and a drop-in that opens the site's own folders;
#   6. the BuildKit builder (CCSU_BUILDER): a docker-container builder capped at CCSU_BUILD_CPUS and
#      CCSU_BUILD_MEMORY with the build slice as its cgroup parent, and checks that each cap took effect;
#   7. checks the runner config with the runner's own parser and secret reader, then enables and starts
#      cc-deploy-runner@<name> (not with --no-start).
# It changes nothing outside those paths: no firewall rule (it prints the ones to add), no compose file, no image.
# Undo: uninstall-runner.sh --instance <name> (keeps the journal and secrets unless --purge).
set -eu
CCSU_SCRIPT="install-runner"
here="$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)"
ccsu_lib="$here/lib"
# shellcheck source=lib/common.sh
. "$here/lib/common.sh"

NODE_VERSION=24.21.0
NODE_SHA256_X64=fd8e59d5a511510f6a298afb548f18c7d2b1be404d8b4a27d94fbe49f56cb2d6
NODE_SHA256_ARM64=6ad1325edbdb5649c379b75a237147a666c95d4f9ae8d340fef2d1575d289ad2
# Install roots. CCSU_PREFIX is for the tests only: it puts every fixed path under a scratch folder.
prefix="${CCSU_PREFIX:-}"
opt="$prefix/opt/cc-self-update"
units="$prefix/etc/systemd/system"

instance=""
site=""
runner_config=""
repo=""
commit=""
branch=""
tarball=""
enrol=0
start=1
while [ $# -gt 0 ]; do
  case "$1" in
    --instance) instance="${2:?}"; shift 2 ;;
    --site) site="${2:?}"; shift 2 ;;
    --runner-config) runner_config="${2:?}"; shift 2 ;;
    --repo) repo="${2:?}"; shift 2 ;;
    --commit) commit="${2:?}"; shift 2 ;;
    --branch) branch="${2:?}"; shift 2 ;;
    --node-tarball) tarball="${2:?}"; shift 2 ;;
    --show-enrolment) enrol=1; shift ;;
    --no-start) start=0; shift ;;
    *) CCSU_DIE_CODE=2 ccsu_die "unknown argument: $1" ;;
  esac
done
if [ -z "$instance" ] || [ -z "$site" ] || [ -z "$runner_config" ] || [ -z "$repo" ] || [ -z "$commit" ]; then
  CCSU_DIE_CODE=2 ccsu_die "usage: install-runner.sh --instance <name> --site <site.env> --runner-config <runner.json> --repo <git dir> --commit <commit>"
fi
case "$instance" in [a-z]*) ;; *) CCSU_DIE_CODE=2 ccsu_die "an instance name is lower-case letters, digits and '-'" ;; esac
case "$instance" in *[!a-z0-9-]*) CCSU_DIE_CODE=2 ccsu_die "an instance name is lower-case letters, digits and '-'" ;; esac
[ "$(id -u)" = 0 ] || [ -n "$prefix" ] || CCSU_DIE_CODE=2 ccsu_die "run as root"
etc="$prefix/etc/cc-self-update/$instance"

ccsu_load_site "$site"
ccsu_need CCSU_TARGET_ID CCSU_STATE_DIR CCSU_JOURNAL CCSU_LOCK CCSU_BUILD_LOCK CCSU_COMPOSE_DIR CCSU_DATA_DIR \
  CCSU_APP_SECRET_COPY CCSU_DOCKER_CONFIG
for tool in git tar sha256sum flock base64 base32 docker systemctl; do
  command -v "$tool" >/dev/null 2>&1 || ccsu_die "this host has no $tool"
done
[ -f "$runner_config" ] || ccsu_die "no runner config at $runner_config"

say() { printf '%s\n' "$*"; }
fingerprint() { sha256sum "$1" | cut -c1-12; }

# 1. Node.
case "$(uname -m)" in
  x86_64) node_arch=x64 node_sha="$NODE_SHA256_X64" ;;
  aarch64 | arm64) node_arch=arm64 node_sha="$NODE_SHA256_ARM64" ;;
  *) ccsu_die "no pinned Node for $(uname -m)" ;;
esac
node_dir="$opt/node-v$NODE_VERSION"
if [ "$("$node_dir/bin/node" --version 2>/dev/null || true)" != "v$NODE_VERSION" ]; then
  mkdir -p "$opt"
  work="$(mktemp -d "$opt/.node.XXXXXX")"
  if [ -n "$tarball" ]; then
    cp -- "$tarball" "$work/node.tar.xz"
  else
    command -v curl >/dev/null 2>&1 || ccsu_die "no curl to fetch Node (or pass --node-tarball)"
    curl -fsSL --proto '=https' -o "$work/node.tar.xz" \
      "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-linux-$node_arch.tar.xz"
  fi
  printf '%s  %s\n' "$node_sha" "$work/node.tar.xz" | sha256sum -c --quiet - ||
    ccsu_die "the Node tarball does not match its pinned SHA-256 (nothing installed)"
  mkdir -p "$work/x"
  tar -xJf "$work/node.tar.xz" -C "$work/x" --strip-components=1
  if [ -d "$node_dir" ]; then mv -- "$node_dir" "$work/old"; fi
  mv -- "$work/x" "$node_dir"
  rm -r -- "$work"
fi
ln -sfn "node-v$NODE_VERSION" "$opt/node.tmp" && mv -T -- "$opt/node.tmp" "$opt/node"
say "node      $opt/node (v$NODE_VERSION)"

# 2. The runner's code at <commit>, through a root-owned mirror of <branch> (never git in <repo> itself as root).
if [ "$commit" = "${branch:-$CCSU_BRANCH}" ]; then
  commit_ref="refs/heads/$commit"
else
  case "$commit" in *[!0-9a-f]* | '' | ?????? | ????? | ???? | ??? | ?? | ?) CCSU_DIE_CODE=2 ccsu_die "--commit must be the branch's name or a commit id (7 to 64 hex)" ;; esac
  commit_ref="$commit"
fi
mkdir -p "$CCSU_STATE_DIR"
chmod 0700 "$CCSU_STATE_DIR"
site_repo="${CCSU_REPO:-}"
site_mirror="${CCSU_MIRROR:-}"
CCSU_REPO="$repo"
CCSU_MIRROR="$CCSU_STATE_DIR/runner-code.git"
ccsu_mirror_sync "${branch:-$CCSU_BRANCH}"
sha="$(ccsu_mirror_git rev-parse --verify --quiet "$commit_ref^{commit}")" ||
  ccsu_die "no commit $commit on ${branch:-$CCSU_BRANCH} of $repo"
ccsu_mirror_git merge-base --is-ancestor "$sha" "refs/heads/${branch:-$CCSU_BRANCH}" ||
  ccsu_die "$commit is not on ${branch:-$CCSU_BRANCH} of $repo"
code="$opt/$sha"
if [ ! -f "$code/.complete" ]; then
  stage="$(mktemp -d "$opt/.code.XXXXXX")"
  ccsu_mirror_git archive --format=tar -o "$stage.tar" "$sha" deploy-runner runner/src/strict.ts packaging/self-update
  tar -x -C "$stage" -f "$stage.tar"
  rm -f -- "$stage.tar"
  printf '{ "private": true, "type": "module" }\n' >"$stage/package.json"
  printf '%s\n' "$sha" >"$stage/.complete"
  if [ -d "$code" ]; then mv -- "$code" "$stage.old" && rm -r -- "$stage.old"; fi
  mv -- "$stage" "$code"
fi
ln -sfn "$sha" "$opt/current.tmp" && mv -T -- "$opt/current.tmp" "$opt/current"
say "code      $opt/current -> $sha"
CCSU_REPO="$site_repo"
CCSU_MIRROR="$site_mirror"
# The builds' own mirror of the canonical repository, made now so a first deploy finds it (and so a host where the
# unprivileged git cannot read the repository fails here, not in a person's deploy).
if [ -n "$CCSU_REPO" ]; then
  ccsu_mirror_sync "$CCSU_BRANCH"
  say "mirror    $CCSU_MIRROR ($CCSU_BRANCH of $CCSU_REPO, read as ${CCSU_GIT_USER:-$CCSU_DATA_OWNER})"
fi

# 3. Folders and config.
umask 077
mkdir -p "$etc" "$CCSU_STATE_DIR/ship" "$CCSU_STATE_DIR/snapshots" "$CCSU_STATE_DIR/build" "$CCSU_DOCKER_CONFIG" \
  "$(dirname -- "$CCSU_LOCK")" "$(dirname -- "$CCSU_BUILD_LOCK")"
chmod 0700 "$etc" "$CCSU_STATE_DIR" "$CCSU_STATE_DIR/ship" "$CCSU_STATE_DIR/snapshots" "$CCSU_STATE_DIR/build" \
  "$CCSU_DOCKER_CONFIG"
install -m 0644 -- "$site" "$etc/site.env.new" && mv -- "$etc/site.env.new" "$etc/site.env"
install -m 0600 -- "$runner_config" "$etc/runner.json.new" && mv -- "$etc/runner.json.new" "$etc/runner.json"
say "config    $etc/site.env, $etc/runner.json"

# 4. Secrets (made here, kept when present, never printed).
make_secret() {
  [ -s "$1" ] && { chmod 0600 "$1"; return 0; }
  case "$2" in
    base64) head -c 32 /dev/urandom | base64 | tr -d '\n' >"$1.new" ;;
    base32) head -c 20 /dev/urandom | base32 | tr -d '=\n' >"$1.new" ;;
  esac
  printf '\n' >>"$1.new"
  chmod 0600 "$1.new"
  mv -- "$1.new" "$1"
}
make_secret "$etc/app.secret" base64
make_secret "$etc/watchdog.secret" base64
make_secret "$etc/owner.totp" base32
owner_uid="${CCSU_DATA_OWNER%%:*}"
owner_gid="${CCSU_DATA_OWNER#*:}"
mkdir -p "$(dirname -- "$CCSU_APP_SECRET_COPY")"
if [ "$(id -u)" = 0 ]; then
  install -o "$owner_uid" -g "$owner_gid" -m 0600 -- "$etc/app.secret" "$CCSU_APP_SECRET_COPY"
else
  install -m 0600 -- "$etc/app.secret" "$CCSU_APP_SECRET_COPY"
fi
say "secret    $etc/app.secret ($(fingerprint "$etc/app.secret"))"
say "secret    $CCSU_APP_SECRET_COPY ($(fingerprint "$CCSU_APP_SECRET_COPY"), the app's copy, owner $CCSU_DATA_OWNER)"
say "secret    $etc/watchdog.secret ($(fingerprint "$etc/watchdog.secret"))"
say "secret    $etc/owner.totp ($(fingerprint "$etc/owner.totp"), the status page's authenticator)"
if [ "$enrol" = 1 ]; then
  if [ -t 1 ] && [ -w /dev/tty ]; then
    totp="$(tr -d '\n' <"$etc/owner.totp")"
    printf 'otpauth://totp/Cuck%%20Code%%20deploys:%s?secret=%s&issuer=Cuck%%20Code%%20deploys&digits=6&period=30\n' \
      "$instance" "$totp" >/dev/tty
    unset totp
  else
    ccsu_say "--show-enrolment writes to a terminal only; skipped"
  fi
fi
umask 022

# 5. Units.
mkdir -p "$units" "$units/cc-deploy-runner@$instance.service.d"
install -m 0644 -- "$here/systemd/cc-build.slice" "$units/cc-build.slice"
install -m 0644 -- "$here/systemd/cc-deploy-runner@.service" "$units/cc-deploy-runner@.service"
{
  printf '# Written by install-runner.sh from %s: the folders this instance writes besides its state.\n' "$etc/site.env"
  printf '[Service]\n'
  printf 'ReadWritePaths=%s\n' "$CCSU_COMPOSE_DIR" "$CCSU_DATA_DIR" "$(dirname -- "$CCSU_APP_SECRET_COPY")" \
    "$CCSU_STATE_DIR" "$CCSU_DOCKER_CONFIG"
  printf 'Environment=DOCKER_CONFIG=%s\n' "$CCSU_DOCKER_CONFIG"
} >"$units/cc-deploy-runner@$instance.service.d/paths.conf"
[ -n "$prefix" ] || systemctl daemon-reload
say "units     $units/cc-deploy-runner@.service, $units/cc-build.slice"

# 6. The capped builder.
DOCKER_CONFIG="$CCSU_DOCKER_CONFIG"
export DOCKER_CONFIG
cpus="${CCSU_BUILD_CPUS:-2}"
memory="${CCSU_BUILD_MEMORY:-8g}"
case "$cpus" in '' | *[!0-9]*) ccsu_die "CCSU_BUILD_CPUS must be a whole number" ;; esac
if ! docker buildx inspect "$CCSU_BUILDER" >/dev/null 2>&1; then
  docker buildx create --name "$CCSU_BUILDER" --driver docker-container \
    --driver-opt "cgroup-parent=$CCSU_SLICE,memory=$memory,memory-swap=$memory,cpu-quota=$((cpus * 100000)),cpu-period=100000,cpu-shares=128" \
    >/dev/null
fi
docker buildx inspect --bootstrap "$CCSU_BUILDER" >/dev/null
caps="$(docker inspect -f '{{.HostConfig.Memory}} {{.HostConfig.CpuQuota}} {{.HostConfig.CpuPeriod}} {{.HostConfig.CgroupParent}}' \
  "buildx_buildkit_${CCSU_BUILDER}0")"
want_mem="$(numfmt --from=iec "$(printf '%s' "$memory" | tr '[:lower:]' '[:upper:]')")"
# With Docker's systemd cgroup driver, buildx ignores cgroup-parent (it is a cgroupfs option): the builder's own
# container scope carries the caps, and its CPU weight is the low cpu-shares instead of the slice's.
if [ "$(docker info -f '{{.CgroupDriver}}' 2>/dev/null || true)" = systemd ]; then
  want_parent=""
  shares="$(docker inspect -f '{{.HostConfig.CpuShares}}' "buildx_buildkit_${CCSU_BUILDER}0")"
  [ "$shares" = 128 ] || ccsu_die "the builder's CPU weight did not take effect (cpu-shares: $shares)"
  where="its own scope, cpu-shares 128 (the systemd cgroup driver ignores cgroup-parent)"
else
  want_parent="$CCSU_SLICE"
  where="$CCSU_SLICE"
fi
[ "$caps" = "$want_mem $((cpus * 100000)) 100000 $want_parent" ] ||
  ccsu_die "the builder's caps did not take effect (memory, CPU quota, period, cgroup parent: $caps)"
say "builder   $CCSU_BUILDER (${cpus} CPUs, $memory, in $where)"

# 7. Check with the runner's own code, then start.
"$opt/node/bin/node" --input-type=module -e '
  const [configTs, file] = process.argv.slice(1);
  const { loadConfig, readSecretFile } = await import(configTs);
  const config = loadConfig(file);
  for (const client of config.clients.values()) readSecretFile(client.secretFile);
' "$opt/current/deploy-runner/src/config.ts" "$etc/runner.json" ||
  ccsu_die "the runner config does not load (see above); nothing was started"
say "checked   the runner config loads and its secrets are readable by root only"

if [ "$start" = 1 ] && [ -z "$prefix" ]; then
  systemctl enable --now "cc-deploy-runner@$instance.service" >/dev/null
  systemctl restart "cc-deploy-runner@$instance.service"
  say "started   cc-deploy-runner@$instance"
fi
say "firewall  (not changed) open the runner's API port to the watchdog's address only, and the status page's port to the network you name"
