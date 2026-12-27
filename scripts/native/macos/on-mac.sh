#!/bin/bash
# The macOS harness driven ON the Mac, from a copy of the source tree that is already there: the job queue's macos
# class (`rq run --class macos --cwd <checkout> -- bash scripts/native/macos/on-mac.sh`) copies the checkout's files
# into a run folder on the Mac and runs this in it. Same steps and the same cleanup as `docker/run.sh macos-remote`
# (scripts/native/macos/remote.sh, which drives them from Linux over SSH); only the staging differs.
#
#   SOURCE_COMMIT=<sha> bash scripts/native/macos/on-mac.sh [step...]     (default: preflight build verify smoke install wdio)
#
# 1. stages ~/<slug>-native-<time>: scripts/native/macos/{run.sh,gui-job.sh}, params.env (scripts/native/macos/
#    params.sh) and repo.tgz (this tree without node_modules and build output);
# 2. runs the steps through run.sh, one after the other; nothing runs after a failed preflight or build;
# 3. prints every log of out/, then ALWAYS runs run.sh cleanup (an EXIT trap), which removes the session folder and
#    everything the app wrote, and prints the footprint.
#
# The machine needs what remote.sh's target needs (run.sh preflight checks it): the user logged in at the console
# (auto-login on a VM), Command Line Tools, rustup with the pinned toolchain and both darwin targets, Node 24+, the
# pinned pnpm, network for the frozen installs. Portable bash 3.2.
set -uo pipefail

tree=$(cd "$(dirname "$0")/../../.." && pwd)
here="$tree/scripts/native/macos"
export PATH="$HOME/.local/node/bin:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

die() {
  echo "on-mac: $*" >&2
  exit 1
}
for tool in node pnpm tar; do command -v "$tool" >/dev/null || die "$tool is required"; done

# The brand scripts need the tree's dependencies (the build step installs its own copy from the same store).
(cd "$tree" && pnpm install --frozen-lockfile --reporter=silent) || die 'pnpm install failed in the tree'
eval "$(node "$tree/scripts/brand-env.ts" --sh)" || die 'brand-env failed'
[ -n "${BRAND_SLUG:-}" ] || die 'brand-env gave no BRAND_SLUG'
session="${BRAND_SLUG}-native-$(date +%Y%m%d-%H%M%S)"
session_dir="$HOME/$session"
[ ! -e "$session_dir" ] || die "$session_dir exists"
mkdir -p "$session_dir/scripts" "$session_dir/out"
cp "$here/run.sh" "$here/gui-job.sh" "$session_dir/scripts/"
bash "$here/params.sh" "$tree" "${SOURCE_COMMIT:-unknown}" >"$session_dir/params.env" || die 'params.env failed'
(cd "$tree" && tar -czf "$session_dir/repo.tgz" --exclude ./.git --exclude ./node_modules --exclude '*/node_modules' \
  --exclude ./src-tauri/target --exclude ./artifacts --exclude ./test-results --exclude ./dist .) ||
  die 'cannot pack the tree'
du -sh "$session_dir" >&2

steps=()
statuses=()
finish() {
  local status=$? i f
  set +e
  echo
  echo "== logs ($session_dir/out)"
  for f in "$session_dir"/out/*; do
    [ -f "$f" ] || continue
    echo "--- $(basename "$f") (tail)"
    tail -n 80 "$f"
  done
  echo
  echo '== cleanup (always)'
  steps+=(cleanup)
  if bash "$session_dir/scripts/run.sh" cleanup; then statuses+=(OK); else
    statuses+=(FAILED)
    rm -rf "$session_dir"
    status=1
  fi
  echo
  echo '== on-mac summary'
  for i in "${!steps[@]}"; do printf '  %-10s %s\n' "${steps[$i]}" "${statuses[$i]}"; done
  exit "$status"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

if [ $# -gt 0 ]; then plan=("$@"); else plan=(preflight build verify smoke install wdio); fi
failed=0
for step in "${plan[@]}"; do
  echo
  echo "== step $step"
  steps+=("$step")
  # `wdio:<spec>[,<spec>…]` runs the suite's wdio step on those specs only (run.sh's WDIO_SPEC).
  case "$step" in
    wdio:*) run=(env "WDIO_SPEC=${step#wdio:}" bash "$session_dir/scripts/run.sh" wdio) ;;
    *) run=(bash "$session_dir/scripts/run.sh" "$step") ;;
  esac
  if "${run[@]}"; then statuses+=(OK); else
    statuses+=(FAILED)
    failed=1
    if [ "$step" = preflight ] || [ "$step" = build ]; then break; fi
  fi
done
[ "$failed" = 0 ]
