#!/usr/bin/env bash
# The app's sign-in state: each mutant must make tests/unit/code/server-access.test.tsx fail. The files are restored
# after each run, whatever happens. Run from the repository root, through the memory gate (heavy or rq).
#   1. status-only: the worker reads a relay's or gateway's bare answer by its status again (a signed-out window's 503
#      is "The service is temporarily unavailable." on every panel, as on 2026-11-23).
#   2. gate-never-stands: the shell never shows the sign-in state, whatever the requests fail with.
set -u
cd "$(dirname "$0")/../../.."
TEST=tests/unit/code/server-access.test.tsx
run() { pnpm exec vitest run "$TEST" >"/tmp/server-access-mutant-$1.log" 2>&1; }
caught=0
total=0
# name, file, then (old, new) pairs: each old must occur exactly once.
mutate() {
  local name=$1 file=$2
  shift 2
  total=$((total + 1))
  cp "$file" "$file.orig"
  python3 - "$file" "$@" <<'PY'
import sys
p = sys.argv[1]; pairs = sys.argv[2:]; s = open(p).read()
for old, new in zip(pairs[0::2], pairs[1::2]):
    assert s.count(old) == 1, f'mutant anchor not found once in {p}: {old!r}'
    s = s.replace(old, new)
open(p, 'w').write(s)
PY
  if run "$name"; then echo "MUTANT SURVIVED: $name (log /tmp/server-access-mutant-$name.log)"; else echo "caught: $name"; caught=$((caught + 1)); fi
  mv "$file.orig" "$file"
}
mutate status-only src/api/worker/http-backend.ts \
  '      const access = accessErrorOf(body);' \
  '      const access = (void accessErrorOf, null);'
mutate gate-never-stands src/app/server-access/ServerAccessGate.tsx \
  '  if (problem === null) return children;' \
  '  if (problem === null || problem !== null) return children;'
echo "mutants caught: $caught/$total"
[ "$caught" -eq "$total" ]
