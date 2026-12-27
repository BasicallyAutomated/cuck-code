#!/usr/bin/env bash
# L.23 part 1's mutants: each one must make server/features/swarm/verify-swarm-coordination.test.ts fail. The files
# are restored after each run, whatever happens. Run from the repository root, through the memory gate (heavy or rq).
#   1. claimed-twice: the claim's compare-and-swap takes an item that another session already holds.
#   2. engine-ceiling-ignored: the served machine lends an engine to a peer it keeps at Sandbox.
#   3. room-echo: a post a peer made here is relayed back to that peer.
set -u
cd "$(dirname "$0")/../../.."
TEST=server/features/swarm/verify-swarm-coordination.test.ts
run() { SERVER_TEST_POSTGRES=off pnpm exec vitest run --project server "$TEST" >"/tmp/swarm-coordination-mutant-$1.log" 2>&1; }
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
  if run "$name"; then echo "MUTANT SURVIVED: $name (log /tmp/swarm-coordination-mutant-$name.log)"; else echo "caught: $name"; caught=$((caught + 1)); fi
  mv "$file.orig" "$file"
}
mutate claimed-twice server/features/swarm/coordination-queue.ts \
  "eb.or([eb('state', '=', 'queued'), eb.and([eb('state', '=', 'claimed'), eb('lease_expires_at', '<=', now)])])" \
  "eb.or([eb('state', '!=', 'done')])"
mutate engine-ceiling-ignored server/features/swarm/engines-host.ts \
  "rank(ceiling) >= rank('direct');" \
  "ceiling !== 'none';"
mutate room-echo server/features/swarm/coordination.ts \
  "originOf(post) !== entry.remote.instanceId" \
  "originOf(post) !== 'nobody'"
echo "mutants caught: $caught/3"
[ "$caught" -eq 3 ]
