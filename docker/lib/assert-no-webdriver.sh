#!/usr/bin/env bash
# Release gate: a release build carries no E2E/WebDriver code. The WebDriver server and execute bridge
# (cargo feature `e2e`) and the @wdio guest JS exist only in the E2E flavour; this proves it three
# independent ways, from the repo root, after `pnpm tauri build`:
#   1. the release feature set's dependency graph has no tauri-plugin-wdio* (`cargo tree -e features`);
#   2. the release binary contains none of the plugins' marker strings;
#   3. the frontend it embeds (dist/tauri: .js/.html) contains none of the guest-JS markers, and none of the
#      native suite's fixtures (tests/native/fixtures, staged into the E2E frontend only).
#
#   docker/lib/assert-no-webdriver.sh <release binary> [<cargo target triple>]
#
# Portable bash (macOS bash 3.2, Git Bash on Windows, Linux) — CI runs it on every bundle job.
set -euo pipefail

binary=${1:?usage: assert-no-webdriver.sh <release binary> [<target triple>]}
target=${2:-}
manifest=src-tauri/Cargo.toml
frontend=dist/tauri

fail() {
  echo "assert-no-webdriver: FAIL: $*" >&2
  exit 1
}

# grep, failing closed: 0 = found, 1 = not found, anything else (unreadable file, bad pattern) aborts the
# gate instead of reading as "not found". `exit` in fail() ends the script even inside an `if` condition.
found() {
  local status=0
  grep "$@" || status=$?
  case $status in
    0) return 0 ;;
    1) return 1 ;;
    *) fail "grep $* failed (exit $status)" ;;
  esac
}

[ -s "$binary" ] || fail "no binary at $binary"
[ -d "$frontend" ] || fail "no built frontend at $frontend"

# 1. Dependency graph. Captured first so a cargo failure (stale lock under --locked, missing target, registry
#    error) fails the gate; the positive control proves the output is the real graph before trusting a miss.
tree_args=(tree --manifest-path "$manifest" --locked --edges 'normal,features' --prefix none)
if [ -n "$target" ]; then tree_args+=(--target "$target"); fi
tree=$(cargo "${tree_args[@]}") || fail "cargo ${tree_args[*]} failed"
found -q -E '^tauri v[0-9]' <<<"$tree" || fail 'cargo tree printed no tauri crate: not the graph this gate expects'
if found -E '^tauri-plugin-wdio' <<<"$tree"; then
  fail 'tauri-plugin-wdio* is in the release dependency graph'
fi

# 2. The release binary.
if found -a -q -E 'TAURI_WEBDRIVER_PORT|wdio-webdriver|plugin:wdio' "$binary"; then
  fail "$binary contains WebDriver plugin code"
fi

# 3. The embedded frontend — executable assets only: sourcemaps carry source text (comments that mention
#    the plugin included). Positive control: there must be scripts to search.
[ -n "$(find "$frontend" -name '*.js' -print | head -n 1)" ] || fail "no .js files under $frontend"
if found -r -l -E --include='*.js' --include='*.mjs' --include='*.html' '__wdio_mocks__|wdioTauri|plugin:wdio' "$frontend"; then
  fail "the release frontend ($frontend) ships the @wdio guest plugin"
fi
if [ -e "$frontend/e2e-fixtures" ] ||
  found -r -l -E --include='*.js' --include='*.mjs' --include='*.html' 'native-e2e-fixture' "$frontend"; then
  fail "the release frontend ($frontend) ships a native E2E fixture (tests/native/fixtures)"
fi

echo "assert-no-webdriver: OK ($binary${target:+, $target})"
