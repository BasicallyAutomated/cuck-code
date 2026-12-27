#!/usr/bin/env bash
# macOS verification on a real Mac (or a macOS VM), driven from Linux over SSH (`docker/run.sh macos-remote`).
#
#   docker/run.sh macos-remote <ssh-target>        (or MACOS_SSH_TARGET=<ssh-target>)
#
#   MACOS_SSH_PORT=<port>    a non-default SSH port (e.g. a VM's forwarded one)
#   MACOS_SSH_OPTS='<opts>'  extra ssh/scp options, word-split (e.g. -o UserKnownHostsFile=<file>)
#   MACOS_MIC_PROMPT=1       also run the `mic` step after smoke: the microphone permission prompt, denied and then
#                            allowed, by an operator at the Mac's screen (it needs an audio input device: a VM has
#                            none until a virtual one is installed); MACOS_MIC_TIMEOUT=<s> per answer (default 900)
#
# 1. stages a session folder: scripts/native/macos/{run.sh,gui-job.sh}, params.env (brand-derived names, the E2E
#    identity and the toolchain pins: no script there holds a brand literal) and repo.tgz (the checkout's tracked
#    files as they are in the working tree);
# 2. copies it to ~/<slug>-native-<time> on the target and runs run.sh preflight, build, verify, smoke, install,
#    (mic,) wdio there, one SSH call each (run.sh says what each does); nothing runs after a failed preflight or build;
# 3. copies the logs back to test-results/macos-remote/<session>/out/ and ALWAYS runs run.sh cleanup (an EXIT
#    trap, also on failure or Ctrl+C), which removes everything the session created and prints the footprint.
#
# The Mac builds from source (the bundle is built and signed where it runs; there is no cross-build): Command Line
# Tools, rustup with the pinned toolchain and both darwin targets, Node 24+ and the pinned pnpm, network for the
# frozen installs. The SSH user must be logged in at the console (the smoke and the suite run as LaunchAgents in that
# GUI session). Real input (the Tab-order case) needs the Accessibility permission for the target's `node`; without
# it those specs skip, with the reason in the log. Booting and shutting down a VM is not part of this.
set -euo pipefail

repo_root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../../.." && pwd)
readonly repo_root
here="$repo_root/scripts/native/macos"

die() {
  printf 'macos-remote: %s\n' "$*" >&2
  exit 1
}
log() { printf '\n== %s\n' "$*" >&2; }

target=${1:-${MACOS_SSH_TARGET:-}}
[[ -n $target ]] || die 'usage: docker/run.sh macos-remote <ssh-target> (or set MACOS_SSH_TARGET)'
for tool in ssh scp git node; do command -v "$tool" >/dev/null || die "$tool is required"; done
ssh_opts=(-o BatchMode=yes -o ConnectTimeout=15 -o ServerAliveInterval=30)
# shellcheck disable=SC2206 # word splitting of the extra options is intended
[[ -z ${MACOS_SSH_OPTS:-} ]] || ssh_opts+=(${MACOS_SSH_OPTS})
ssh_cmd=(ssh "${ssh_opts[@]}")
scp_cmd=(scp -q "${ssh_opts[@]}")
if [[ -n ${MACOS_SSH_PORT:-} ]]; then
  ssh_cmd+=(-p "$MACOS_SSH_PORT")
  scp_cmd+=(-P "$MACOS_SSH_PORT")
fi

eval "$(node "$repo_root/scripts/brand-env.ts" --sh)"
session="${BRAND_SLUG}-native-$(date +%Y%m%d-%H%M%S)"

stage_root="$repo_root/src-tauri/target/.tmp/macos-remote"
stage="$stage_root/$session"
rm -rf "$stage_root"
mkdir -p "$stage/scripts" "$stage/out"
log "stage $stage"
cp "$here/run.sh" "$here/gui-job.sh" "$stage/scripts/"
bash "$here/params.sh" "$repo_root" "$(git -C "$repo_root" rev-parse --short=7 HEAD)$(
  [[ -z $(git -C "$repo_root" status --porcelain --untracked-files=no) ]] || echo '-dirty'
)" >"$stage/params.env"
git -C "$repo_root" ls-files -z | (cd "$repo_root" && tar --null -T - -czf "$stage/repo.tgz")
du -sh "$stage" >&2

steps=()
statuses=()
uploaded=0
finish() {
  local status=$?
  set +e
  if ((uploaded)); then
    log "results → test-results/macos-remote/$session/"
    mkdir -p "$repo_root/test-results/macos-remote/$session"
    "${scp_cmd[@]}" -r "$target:$session/out" "$repo_root/test-results/macos-remote/$session/"
    log "cleanup on $target (always)"
    steps+=(cleanup)
    if "${ssh_cmd[@]}" "$target" bash "$session/scripts/run.sh" cleanup; then
      statuses+=(OK)
    else
      statuses+=(FAILED)
      # The harness may be missing (a broken upload): remove the session folder at least.
      "${ssh_cmd[@]}" "$target" rm -rf "$session"
      status=1
    fi
  fi
  rm -rf "$stage_root"
  log 'macos-remote summary'
  local i
  for i in "${!steps[@]}"; do printf '  %-10s %s\n' "${steps[$i]}" "${statuses[$i]}" >&2; done
  exit "$status"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

log "upload to $target:$session"
uploaded=1
"${scp_cmd[@]}" -r "$stage" "$target:"

plan=(preflight build verify smoke install)
[[ ${MACOS_MIC_PROMPT:-0} != 1 ]] || plan+=(mic)
plan+=(wdio)
failed=0
for step in "${plan[@]}"; do
  log "step $step"
  steps+=("$step")
  if "${ssh_cmd[@]}" "$target" bash "$session/scripts/run.sh" "$step"; then
    statuses+=(OK)
  else
    statuses+=(FAILED)
    failed=1
    # Nothing else may run on an unknown machine state or without the builds.
    if [[ $step == preflight || $step == build ]]; then break; fi
  fi
done
((failed == 0))
