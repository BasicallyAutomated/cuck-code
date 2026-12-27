#!/usr/bin/env bash
# Desktop smoke for a SHIPPED app on a machine with a display (CI macOS/Windows runners, a workstation):
# launch the release binary as built or installed, wait ≤ 60 s for its app-ready line (docker/lib/app-ready.sh),
# then kill it. Linux containers use smoke-linux.sh (package install + Xvfb) instead.
#
#   smoke-launch.sh [--also-log <plugin-log file>] -- <binary> [args...]
#
# --also-log: tauri-plugin-log's LogDir file, read as well as stdout. Needed where a GUI-subsystem
# process may not write to an inherited stdout (Windows release builds). Its location, per OS:
#   Windows  %LOCALAPPDATA%\<identifier>\logs\<productName>.log
#   macOS    ~/Library/Logs/<identifier>/<productName>.log
#   Linux    ~/.local/share/<identifier>/logs/<productName>.log
#
# Portable bash (macOS bash 3.2, Git Bash). Ran on macOS 15.7.9 (the macOS VM, 2026-10-16); not yet on Windows
# (docs/native-builds.md).
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=docker/lib/app-ready.sh
. "$here/app-ready.sh"

also_log=''
while [ $# -gt 0 ]; do
  case "$1" in
    --also-log)
      also_log=$2
      shift 2
      ;;
    --)
      shift
      break
      ;;
    *) break ;;
  esac
done
[ $# -gt 0 ] || {
  echo 'usage: smoke-launch.sh [--also-log FILE] -- <binary> [args...]' >&2
  exit 2
}

log=$(mktemp "${TMPDIR:-/tmp}/app-smoke.XXXXXX")
if [ -n "$also_log" ]; then rm -f "$also_log"; fi
binary=$1
# Local mode's engine (scripts/native/engine-bundle.ts): a build that carries it has the pinned Node next to the
# binary (`<binary>-node`); the UI must then reach it (engine=ready), and the engine must stop with a killed app.
engine_bin="${binary%.exe}-node"
if [ -x "$engine_bin" ] || [ -x "$engine_bin.exe" ]; then
  export APP_READY_ENGINE=1
  echo "== engine: $("$engine_bin" --version 2>/dev/null || "$engine_bin.exe" --version) at $engine_bin"
fi

echo "== launch $binary (≤ 60 s for app-ready)"
"$@" >"$log" 2>&1 &
pid=$!

cleanup() {
  kill "$pid" >/dev/null 2>&1 || true
  # Git Bash: make sure the native Windows process is gone too.
  if command -v taskkill >/dev/null 2>&1; then
    taskkill //F //T //IM "$(basename "$binary")" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

app_ready_await "$log" "$pid" 60 "$also_log"

# The engine runs as the app's child and stops with it: the app is killed (SIGKILL, as a crash would end it) and
# the engine must go by itself (its stdin lifeline closes). POSIX hosts; on Windows engine-install.ps1 checks it.
if [ "${APP_READY_ENGINE:-}" = 1 ] && ! command -v taskkill >/dev/null 2>&1; then
  engine_pid=$(pgrep -P "$pid" -f -- "$engine_bin" 2>/dev/null | head -n 1 || true)
  if [ -z "$engine_pid" ]; then
    echo "smoke: FAIL: no engine process ($engine_bin) is a child of the app (pid $pid)" >&2
    exit 1
  fi
  echo "engine pid $engine_pid, child of the app (pid $pid): $(ps -o command= -p "$engine_pid" | cut -c1-200)"
  kill -KILL "$pid"
  waited=0
  while kill -0 "$engine_pid" 2>/dev/null && [ "$waited" -lt 30 ]; do
    sleep 0.5
    waited=$((waited + 1))
  done
  if kill -0 "$engine_pid" 2>/dev/null; then
    kill -KILL "$engine_pid" 2>/dev/null || true
    echo 'smoke: FAIL: the engine outlived its app (killed with SIGKILL)' >&2
    exit 1
  fi
  echo 'engine: stopped with its app (the app was killed with SIGKILL, the lifeline closed): PASS'
fi
