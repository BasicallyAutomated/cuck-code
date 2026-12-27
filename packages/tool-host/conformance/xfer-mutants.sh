#!/bin/bash
# Mutants for transfer in frames (ledger L.20, cc232; ./worker-xfer.test.ts). Each weakens ONE receiver check on ONE
# host and expects the refusal case that guards it to FAIL (a mutant that passes is not caught):
#   node oversized / out-of-order: the `xferSeams` (run inside worker-xfer.test.ts as its MUTANT cases)
#   rust oversized / out-of-order: a `--features xfer-mutants` build, TOOL_HOST_XFER_MUTANT naming the check
# Nothing is edited in place: the Rust mutant is a feature build into its own target folder.
# Usage (from the repository root, through rq or heavy): bash packages/tool-host/conformance/xfer-mutants.sh
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
cd "$ROOT"
TARGET="${CARGO_TARGET_DIR:-$ROOT/src-tauri/target}-xfer-mutants"
caught=0
total=0
(cd src-tauri && CARGO_TARGET_DIR="$TARGET" cargo build -q -p app-tool-host --bin tool-host --features xfer-mutants) || {
  echo "the mutant build failed"
  exit 2
}
run_rust() {
  TOOL_HOST_RUST_BIN="$TARGET/debug/tool-host" REQUIRE_RUST_HOST=1 TOOL_HOST_XFER_MUTANT="$1" \
    node node_modules/vitest/vitest.mjs run --reporter=dot --project node packages/tool-host/conformance/worker-xfer.test.ts \
    -t "rust worker side .*$2" > /dev/null 2>&1
}
for mutant in "oversized:refuses a frame over 64 KiB" "out-of-order:refuses a chunk past the next one"; do
  name="${mutant%%:*}"
  test="${mutant#*:}"
  total=$((total + 1))
  if run_rust "$name" "$test"; then
    echo "NOT caught: rust $name (the refusal case passed)"
  else
    echo "caught: rust $name"
    caught=$((caught + 1))
  fi
done
# The Node mutants are cases of the suite itself (a weakened seam must make its refusal check answer false).
total=$((total + 2))
if node node_modules/vitest/vitest.mjs run --reporter=dot --project node packages/tool-host/conformance/worker-xfer.test.ts \
  -t "node mutants are caught" > /dev/null 2>&1; then
  echo "caught: node oversized, node out-of-order"
  caught=$((caught + 2))
else
  echo "NOT caught: a node mutant"
fi
echo "mutants caught: $caught/$total"
[ "$caught" -eq "$total" ]
