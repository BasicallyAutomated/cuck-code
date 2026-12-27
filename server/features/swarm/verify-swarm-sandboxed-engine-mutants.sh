#!/usr/bin/env bash
# L.23's sandboxed-engine mutant: it must make server/features/swarm/verify-swarm-sandboxed-engine.test.ts fail. The
# file is restored after the run, whatever happens. Run from the repository root, through the memory gate (heavy or rq).
# The proof runs unmutated first (a red proof would make every mutant look caught).
#   1. sandbox-skipped: a lease at Sandbox is admitted but its engine started unconfined, as this machine's user.
set -u
cd "$(dirname "$0")/../../.."
TEST=server/features/swarm/verify-swarm-sandboxed-engine.test.ts
run() { SERVER_TEST_POSTGRES=off pnpm exec vitest run --project server "$TEST" >"/tmp/swarm-sandboxed-engine-mutant-$1.log" 2>&1; }
if ! run clean; then echo "the proof fails unmutated (log /tmp/swarm-sandboxed-engine-mutant-clean.log)"; exit 2; fi
caught=0
mutate() { # name, file, old, new
  local name=$1 file=$2
  cp "$file" "$file.orig"
  OLD="$3" NEW="$4" python3 - "$file" <<'PY'
import os, sys
p = sys.argv[1]; s = open(p).read(); old = os.environ['OLD']; new = os.environ['NEW']
assert s.count(old) == 1, f'mutant anchor not found once in {p}'
open(p, 'w').write(s.replace(old, new))
PY
  if run "$name"; then echo "MUTANT SURVIVED: $name (log /tmp/swarm-sandboxed-engine-mutant-$name.log)"; else echo "caught: $name"; caught=$((caught + 1)); fi
  mv "$file.orig" "$file"
}
mutate sandbox-skipped server/features/swarm/engines-host.ts \
  "placement.kind === 'sandboxed' ? { confine: placement.confine } : {}," \
  "{},"
echo "mutants caught: $caught/1"
[ "$caught" -eq 1 ]
