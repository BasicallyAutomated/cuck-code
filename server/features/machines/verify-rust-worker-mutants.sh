#!/usr/bin/env bash
# The real Rust worker's mutants: each one must make server/features/machines/verify-rust-worker.test.ts fail. Files
# are restored after each run, whatever happens. Run from anywhere, through the memory gate (heavy); needs cargo.
#   1. rust-deny-list-allows: the Rust worker's deny list (`input_source_refusal`) allows every source (the binary is
#      rebuilt with it).
#   2. server-sends-no-source: the server leaves the device's input source out of tree.create.
set -u
cd "$(dirname "$0")/../../.."
TEST=server/features/machines/verify-rust-worker.test.ts
LOGS="${TMPDIR:-/tmp}"
BIN="$PWD/src-tauri/target/debug/tool-host"
build() { (cd src-tauri && cargo build -q -p app-tool-host --bin tool-host); }
run() { TOOL_HOST_RUST_BIN="$BIN" SERVER_TEST_POSTGRES=off pnpm exec vitest run --project server "$TEST" >"$LOGS/rust-worker-mutant-$1.log" 2>&1; }
caught=0
mutate() { # name, file, old, new
  local name=$1 file=$2 old=$3 new=$4
  cp "$file" "$file.orig"
  OLD="$old" NEW="$new" python3 - "$file" <<'PY'
import os, sys
p = sys.argv[1]; s = open(p).read(); old = os.environ['OLD']; new = os.environ['NEW']
assert s.count(old) == 1, f'mutant anchor not found once in {p}'
open(p, 'w').write(s.replace(old, new))
PY
  case "$file" in *.rs) build ;; esac
  if run "$name"; then echo "MUTANT SURVIVED: $name (log $LOGS/rust-worker-mutant-$name.log)"; else echo "caught: $name"; caught=$((caught + 1)); fi
  # Copied back (not moved): the restored file gets a new mtime, so cargo rebuilds the binary without the mutant.
  cp "$file.orig" "$file" && rm "$file.orig"
  case "$file" in *.rs) build ;; esac
}
build
# The deny list itself (a source's rules, which a linked location's check builds on: review F1 added that layer, so
# switching off only `SourceRules::allows` no longer opens the device).
mutate rust-deny-list-allows src-tauri/tool-host/src/input_sources.rs \
  "    let parsed = match parse(path, platform) {" \
  "    if !path.is_empty() {
        return None;
    }
    let parsed = match parse(path, platform) {"
mutate server-sends-no-source server/features/machines/trees/devices.ts \
  "    const source = inputs.length === 0 ? null : ((await ctx.sourceOf?.(request.machineId, project.id)) ?? null);" \
  "    const source = null;"
echo "mutants caught: $caught/2"
[ "$caught" -eq 2 ]
