#!/usr/bin/env bash
# Local mode's engine on Windows WITHOUT the desktop session (A1.17, AR.5's desktop install check), driven from Linux
# through the lead's job queue (`rq run --class windows`: the Windows PC, user space, BelowNormal, Session 0).
#
#   ACCEPT_MSVC_LICENSE=1 bash scripts/native/windows/engine-install.sh [--no-build] [--spec]
#
# Run it in a tree with local mode ON (scripts/native/local-mode-flavour.sh in a throwaway copy): the installer
# must carry the engine.
#
# 1. builds the per-user NSIS installer (smoke profile) and the app crate's unit tests as a Windows exe, cross-built
#    with cargo-xwin (docker/run.sh build-windows / build-windows-tests; --no-build uses what artifacts/windows holds);
# 2. stages two folders OUTSIDE the checkout (rq copies a folder inside a git checkout by git's file list, which
#    leaves out ignored build output): `install` (engine-install.ps1, params.json, the installer, engine-smoke.ts) and
#    `tests` (app-shell-tests.exe); the logs land in test-results/windows-engine/;
# 3. runs both on Windows at once, each its own rq job:
#      - `app-shell-tests.exe engine::`: the launcher's tests start real processes there (token, loopback, a crashed
#        engine restarted with the same token, a never-ready engine given up, killed at exit, the stdin lifeline);
#      - engine-install.ps1: install silently, the INSTALLED runtime runs the INSTALLED tree (engine-smoke.ts), the
#        installed app starts its engine as a child, the engine stops when the app is killed, uninstall, footprint
#        clean (the script says each step);
#      - with --spec, engine-spec.ps1: the desktop engine spec (tests/native/specs/engine.e2e.ts) through WebdriverIO
#        against the portable E2E build (docker/run.sh build-windows-e2e), with the test tree from stage-tree.sh.
# Exit 0 only when both pass. rq removes its run folders; the script's own cleanup always uninstalls.
set -euo pipefail

repo_root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../../.." && pwd)
readonly repo_root
here="$repo_root/scripts/native/windows"
rq=${RQ:-$(node "$repo_root/scripts/private-infra-rigs.ts" --sh | sed -n "s/^export RIG_DISPATCHER='\(.*\)'$/\1/p")}

die() {
  printf 'windows-engine: %s\n' "$*" >&2
  exit 1
}
log() { printf '\n== %s\n' "$*" >&2; }

build=1
spec=0
for arg in "$@"; do
  case "$arg" in
    --no-build) build=0 ;;
    --spec) spec=1 ;;
    *) die "unknown argument $arg" ;;
  esac
done
grep -q '"localMode": *true' "$repo_root/src-tauri/brand.gen.json" ||
  die 'local mode is off in this tree: run scripts/native/local-mode-flavour.sh in a throwaway copy first'
[[ -x $rq ]] || die "no job queue at $rq (set RQ)"

if ((build)); then
  [[ ${ACCEPT_MSVC_LICENSE:-} == 1 ]] ||
    die 'the cross-builds download the MSVC CRT/SDK: accept Microsoft'"'"'s license with ACCEPT_MSVC_LICENSE=1'
  log 'build: NSIS installer (smoke profile, with the engine) and the unit-test exe, cross-built'
  bash "$repo_root/docker/run.sh" build-windows --profile smoke
  bash "$repo_root/docker/run.sh" build-windows-tests
  if ((spec)); then bash "$repo_root/docker/run.sh" build-windows-e2e; fi
fi

mapfile -t installers < <(find "$repo_root/artifacts/windows" -maxdepth 1 -name '*-setup.exe' -print)
((${#installers[@]} == 1)) || die "expected one installer in artifacts/windows (found ${#installers[@]})"
tests_exe="$repo_root/artifacts/windows/tests/app-shell-tests.exe"
[[ -s $tests_exe ]] || die "no $tests_exe (docker/run.sh build-windows-tests)"

stage=$(mktemp -d "${TMPDIR:-/tmp}/windows-engine.XXXXXX")
trap 'rm -rf "$stage"' EXIT
results="$repo_root/test-results/windows-engine"
mkdir -p "$results"
mkdir -p "$stage/install/scripts" "$stage/install/installer" "$stage/tests"
cp "$here/engine-install.ps1" "$stage/install/scripts/"
cp "${installers[0]}" "$stage/install/installer/"
cp "$repo_root/scripts/native/engine-smoke.ts" "$stage/install/"
# engine-smoke.ts is an ES module: said here, as the repository's package.json says it at home.
printf '{ "type": "module" }\n' >"$stage/install/package.json"
node "$here/params.ts" "windows-engine-$(date +%Y%m%d-%H%M%S)" >"$stage/install/params.json"
cp "$tests_exe" "$stage/tests/"
if ((spec)); then
  eval "$(node "$repo_root/scripts/brand-env.ts" --sh)"
  e2e_exe="$repo_root/src-tauri/target/xwin-debian13/x86_64-pc-windows-msvc/debug/$BRAND_BINARY_WINDOWS"
  [[ -s $e2e_exe ]] || die "no $e2e_exe (docker/run.sh build-windows-e2e)"
  mkdir -p "$stage/spec/scripts" "$stage/spec/e2e"
  cp "$here/engine-spec.ps1" "$stage/spec/scripts/"
  cp "$stage/install/params.json" "$stage/spec/"
  cp "$e2e_exe" "$stage/spec/e2e/"
  bash "$here/stage-tree.sh" "$stage/spec/stage.tgz"
fi
du -sh "$stage"/* >&2

log 'Windows: the engine tests and the install check, in parallel (rq --class windows)'
"$rq" run --class windows --tier T1 --mem 4 --name windows-engine:tests --cwd "$stage/tests" -- \
  .\\app-shell-tests.exe engine:: --test-threads=1 >"$results/tests.log" 2>&1 &
tests_job=$!
"$rq" run --class windows --tier T1 --mem 6 --name windows-engine:install --cwd "$stage/install" -- \
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\\engine-install.ps1 >"$results/install.log" 2>&1 &
install_job=$!
spec_status=0
if ((spec)); then
  "$rq" run --class windows --tier T1 --mem 8 --name windows-engine:spec --cwd "$stage/spec" -- \
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts\\engine-spec.ps1 >"$results/spec.log" 2>&1 &
  spec_job=$!
fi
tests_status=0
install_status=0
wait "$tests_job" || tests_status=$?
wait "$install_job" || install_status=$?
if ((spec)); then wait "$spec_job" || spec_status=$?; fi

log "engine tests on Windows (exit $tests_status)"
cat "$results/tests.log" >&2
log "install check on Windows (exit $install_status)"
cat "$results/install.log" >&2
if ((spec)); then
  log "engine spec on Windows (exit $spec_status)"
  cat "$results/spec.log" >&2
fi
verdict() { if (($1 == 0)); then echo PASS; else echo "FAIL (exit $1)"; fi; }
log 'windows-engine summary'
printf '  %-8s %s\n' tests "$(verdict "$tests_status")" install "$(verdict "$install_status")" >&2
((spec == 0)) || printf '  %-8s %s\n' spec "$(verdict "$spec_status")" >&2
((tests_status == 0 && install_status == 0 && spec_status == 0))
