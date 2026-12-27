#!/usr/bin/env bash
# L.23 part 2's mutant: it must make server/features/swarm/verify-swarm-peer.test.ts fail. The file is restored
# after the run, whatever happens. Run from the repository root, through the memory gate (heavy or rq).
#   1. terminal-at-sandbox: a peer at this machine's Sandbox ceiling gets a terminal (the Direct check skipped).
set -u
cd "$(dirname "$0")/../../.."
TEST=server/features/swarm/verify-swarm-peer.test.ts
run() { SERVER_TEST_POSTGRES=off pnpm exec vitest run --project server "$TEST" >"/tmp/swarm-peer-mutant-$1.log" 2>&1; }
caught=0
mutate() { # name, file, then pairs of old/new
  local name=$1 file=$2
  shift 2
  cp "$file" "$file.orig"
  while [ "$#" -ge 2 ]; do
    if OLD="$1" NEW="$2" python3 - "$file" <<'PY'
import os, sys
p = sys.argv[1]; s = open(p).read(); old = os.environ['OLD']; new = os.environ['NEW']
assert s.count(old) == 1, f'mutant anchor not found once in {p}'
open(p, 'w').write(s.replace(old, new))
PY
    then :; else echo "ANCHOR MISSING: $name (the file is not what the mutant expects)"; mv "$file.orig" "$file"; exit 2; fi
    shift 2
  done
  if run "$name"; then echo "MUTANT SURVIVED: $name (log /tmp/swarm-peer-mutant-$name.log)"; else echo "caught: $name"; caught=$((caught + 1)); fi
  mv "$file.orig" "$file"
}
mutate terminal-at-sandbox server/features/swarm/peer-worker.ts \
  "      if (!reachesMachine(ceiling))
        throw new PeerRefused(\`A terminal needs Direct" \
  "      if (ceiling === 'none')
        throw new PeerRefused(\`A terminal needs Direct"
echo "mutants caught: $caught/1"
[ "$caught" -eq 1 ]
