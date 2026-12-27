#!/usr/bin/env bash
# Windows verification on a real Windows desktop, driven from Linux over SSH (`docker/run.sh windows-remote`).
#
#   ACCEPT_MSVC_LICENSE=1 docker/run.sh windows-remote <ssh-target>      (or WINDOWS_SSH_TARGET=<ssh-target>)
#
# 1. builds the NSIS installer (release profile) and the portable E2E build with cargo-xwin
#    (docker/run.sh build-windows / build-windows-e2e; the MSVC CRT/SDK license must be accepted);
# 2. stages a session folder: the PowerShell harness (scripts/native/windows/*.ps1), params.json (brand-derived
#    names), the installer, the E2E exe and stage.tgz (the checkout's tracked files, the E2E frontend the exe
#    embeds, and a hoisted node_modules from the frozen lockfile, with its win32 binaries);
# 3. copies it to %LOCALAPPDATA%\<session> on the target (scp, relative to the SSH user's profile) and runs
#    run.ps1 -Step preflight, smoke, wdio there (scripts/native/windows/run.ps1 says what each does);
# 4. copies the logs back to test-results/windows-remote/<session>/out/ and ALWAYS runs -Step cleanup (an EXIT trap,
#    also on failure or Ctrl+C), which removes everything the session created and prints the footprint.
#
# Target requirements: Windows 10/11 with OpenSSH server (key auth; default shell PowerShell or cmd), the SSH user
# logged in at the console (GUI steps run as scheduled tasks in that session; nothing needs elevation), Node >= 24
# on PATH, WebView2 (evergreen) installed, %LOCALAPPDATA% at its default place under the profile. The app's
# windows open on that desktop for a minute or two, and the smoke sends real keystrokes to the app window only
# while it is the foreground window. Nothing is installed besides the app under test, which is uninstalled again.
set -euo pipefail

repo_root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../../.." && pwd)
readonly repo_root
here="$repo_root/scripts/native/windows"

die() {
  printf 'windows-remote: %s\n' "$*" >&2
  exit 1
}
log() { printf '\n== %s\n' "$*" >&2; }

target=${1:-${WINDOWS_SSH_TARGET:-}}
[[ -n $target ]] || die 'usage: docker/run.sh windows-remote <ssh-target> (or set WINDOWS_SSH_TARGET)'
[[ ${ACCEPT_MSVC_LICENSE:-} == 1 ]] ||
  die 'the cross-builds download the MSVC CRT/SDK: accept Microsoft'"'"'s license with ACCEPT_MSVC_LICENSE=1'
for tool in ssh scp; do command -v "$tool" >/dev/null || die "$tool is required"; done
ssh_opts=(-o BatchMode=yes -o ConnectTimeout=15)

eval "$(node "$repo_root/scripts/brand-env.ts" --sh)"
session="${BRAND_SLUG}-native-$(date +%Y%m%d-%H%M%S)"
remote_dir="AppData/Local/$session"
remote_run="AppData\\Local\\$session\\scripts\\run.ps1"

log "build: NSIS installer (release profile) and the E2E build, cross-built"
bash "$repo_root/docker/run.sh" build-windows --profile release
bash "$repo_root/docker/run.sh" build-windows-e2e

stage_root="$repo_root/src-tauri/target/.tmp/windows-remote"
stage="$stage_root/$session"
rm -rf "$stage_root"
mkdir -p "$stage/scripts" "$stage/installer" "$stage/e2e" "$stage/out"
log "stage $stage"
cp "$here"/*.ps1 "$stage/scripts/"
mapfile -t installers < <(find "$repo_root/artifacts/windows" -maxdepth 1 -name '*-setup.exe' -print)
((${#installers[@]} == 1)) || die "expected one installer in artifacts/windows (found ${#installers[@]})"
cp "${installers[0]}" "$stage/installer/"
cp "$repo_root/src-tauri/target/xwin-debian13/x86_64-pc-windows-msvc/debug/$BRAND_BINARY_WINDOWS" "$stage/e2e/"
node "$here/params.ts" "$session" >"$stage/params.json"

# The test tree (scripts/native/windows/stage-tree.sh says what it holds).
bash "$here/stage-tree.sh" "$stage/stage.tgz"
du -sh "$stage" >&2

steps=()
statuses=()
uploaded=0
finish() {
  local status=$?
  set +e
  if ((uploaded)); then
    log "results → test-results/windows-remote/$session/"
    mkdir -p "$repo_root/test-results/windows-remote/$session"
    scp -q -r "${ssh_opts[@]}" "$target:$remote_dir/out" "$repo_root/test-results/windows-remote/$session/"
    log "cleanup on $target (always)"
    if ! ssh "${ssh_opts[@]}" "$target" powershell -NoProfile -ExecutionPolicy Bypass -File "$remote_run" -Step cleanup; then
      steps+=(cleanup)
      statuses+=(FAILED)
      # The harness may be missing (a broken upload): remove the session folder at least.
      ssh "${ssh_opts[@]}" "$target" powershell -NoProfile -Command \
        "\"Remove-Item -Recurse -Force -LiteralPath 'AppData\\Local\\$session' -ErrorAction SilentlyContinue\""
      status=1
    else
      steps+=(cleanup)
      statuses+=(OK)
    fi
  fi
  rm -rf "$stage_root"
  log 'windows-remote summary'
  local i
  for i in "${!steps[@]}"; do printf '  %-10s %s\n' "${steps[$i]}" "${statuses[$i]}" >&2; done
  exit "$status"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

log "upload to $target:$remote_dir"
uploaded=1
scp -q -r "${ssh_opts[@]}" "$stage" "$target:AppData/Local/"

# A GUI step waits for a quiet desk (run.ps1: no input for 10 minutes) and answers 75 when someone is working:
# that is PENDING, not a failure, and the run exits 75 so a caller can record it and try again later.
failed=0
pending=0
for step in preflight smoke wdio; do
  log "step $step"
  steps+=("$step")
  rc=0
  ssh "${ssh_opts[@]}" "$target" powershell -NoProfile -ExecutionPolicy Bypass -File "$remote_run" -Step "$step" || rc=$?
  if ((rc == 0)); then
    statuses+=(OK)
  elif ((rc == 75)); then
    statuses+=(PENDING)
    pending=1
  else
    statuses+=(FAILED)
    failed=1
    # Without a clean preflight nothing else may run (the machine is not in a known state).
    if [[ $step == preflight ]]; then break; fi
  fi
done
if ((failed == 0 && pending == 1)); then exit 75; fi
((failed == 0))
