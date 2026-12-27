#!/usr/bin/env bash
# L.23 control's mutant: it must make server/features/swarm/verify-swarm-control.test.ts fail. The file is restored
# after the run, whatever happens. Run from the repository root of a COPY (the mutant edits the file in place; cc213's
# note: a commit or copy of the tree mid-run would carry the mutated file), through the memory gate (heavy or rq).
#   1. change-with-switch-off: a change over the swarm is applied though the box does not allow changes.
set -u
cd "$(dirname "$0")/../../.."
TEST=server/features/swarm/verify-swarm-control.test.ts
LOGS=${MUTANT_LOGS:-/tmp}
run() { SERVER_TEST_POSTGRES=off pnpm exec vitest run --project server "$TEST" >"$LOGS/swarm-control-mutant-$1.log" 2>&1; }
# The proof itself must pass first, on this copy: a mutant 'caught' by a broken setup proves nothing.
if ! run unmutated; then echo "THE PROOF FAILS UNMUTATED (log $LOGS/swarm-control-mutant-unmutated.log)"; tail -40 "$LOGS/swarm-control-mutant-unmutated.log"; exit 3; fi
echo "unmutated: passes"
caught=0
mutate() { # name, file, then pairs of old/new
  local name=$1 file=$2
  shift 2
  cp "$file" "$file.orig"
  while [ "$#" -ge 2 ]; do
    if OLD="$1" NEW="$2" python3 - "$file" <<'PY'
import os, sys
p = sys.argv[1]; s = open(p).read(); old = os.environ['OLD']; new = os.environ['NEW']
if s.count(old) != 1:
    sys.exit(1)
open(p, 'w').write(s.replace(old, new))
PY
    then :; else echo "ANCHOR MISSING: $name (the file is not what the mutant expects)"; mv "$file.orig" "$file"; exit 2; fi
    shift 2
  done
  if run "$name"; then echo "MUTANT SURVIVED: $name (log $LOGS/swarm-control-mutant-$name.log)"; else echo "caught: $name"; grep -E '×|FAIL' "$LOGS/swarm-control-mutant-$name.log" | head -5; caught=$((caught + 1)); fi
  mv "$file.orig" "$file"
}
mutate change-with-switch-off server/features/swarm/remote-changes.ts \
  "    if (reason === null && !(await this.allowed()))" \
  "    if (reason === null && !(await this.allowed()) && false)"
echo "mutants caught: $caught/1"
[ "$caught" -eq 1 ]
