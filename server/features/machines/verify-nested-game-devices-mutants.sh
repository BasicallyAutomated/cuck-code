#!/usr/bin/env bash
# The devices wave's end-to-end proof's negative controls: each mutant breaks one link of the chain and must make
# server/features/machines/verify-nested-game-devices.test.ts fail. Files are restored after each run, whatever happens.
# Run from anywhere, through the memory gate (heavy).
#   1. offline-wipe-not-queued: a wipe for an offline device is refused instead of put in the durable queue.
#   2. device-inputs-not-linked: the device's tree.create no longer links the project's local inputs.
set -u
cd "$(dirname "$0")/../../.."
TEST=server/features/machines/verify-nested-game-devices.test.ts
LOGS="${TMPDIR:-/tmp}"
run() { SERVER_TEST_POSTGRES=off pnpm exec vitest run --project server "$TEST" >"$LOGS/nested-game-devices-mutant-$1.log" 2>&1; }
caught=0
mutate() { # name, file, old, new
  local name=$1 file=$2 old=$3 new=$4
  cp "$file" "$file.orig"
  trap 'mv "$file.orig" "$file"' EXIT
  OLD="$old" NEW="$new" python3 - "$file" <<'PY'
import os, sys
p = sys.argv[1]; s = open(p).read(); old = os.environ['OLD']; new = os.environ['NEW']
assert s.count(old) == 1, f'mutant anchor not found once in {p}'
open(p, 'w').write(s.replace(old, new))
PY
  if run "$name"; then echo "MUTANT SURVIVED: $name (log $LOGS/nested-game-devices-mutant-$name.log)"; else echo "caught: $name"; caught=$((caught + 1)); fi
  mv "$file.orig" "$file"
  trap - EXIT
}
mutate offline-wipe-not-queued server/features/machines/trees/wipe.ts \
  "  if (!device.online) return enqueue(ctx, row, mode, actorId);" \
  "  if (!device.online) return answer(row, 'refused', { refusal: 'failed', error: 'offline' });"
mutate device-inputs-not-linked packages/cli/src/worker/trees.ts \
  "      orders: order.inputs.filter((input) => typeof input.path === 'string')," \
  "      orders: [],"
echo "mutants caught: $caught/2"
[ "$caught" -eq 2 ]
