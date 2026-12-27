#!/usr/bin/env bash
# L.23's mutants for a session routed to a peer's engine: each must make
# server/features/sessions/verify-swarm-session-routing.test.ts fail. Files are restored after each run, whatever
# happens; a mutant whose anchor is not found once is an ERROR, never "caught". Run from the repository root, through
# the memory gate (heavy or rq), on a copy nobody commits from mid-run.
#   1. events-dropped: the peer engine's text events are dropped silently on their way into A's transcript.
#   2. below-direct-accepted: the peer is not asked before the session moves, so a peer below Direct is accepted.
#   3. moved-without-approval: the agent's `move_session_to_peer` is marked read-only, so its gate never asks.
#   4. folders-below-direct: the peer lists its folders to an instance it lets go only to Sandbox.
set -u
cd "$(dirname "$0")/../../.."
TEST=server/features/sessions/verify-swarm-session-routing.test.ts
run() { SERVER_TEST_POSTGRES=off pnpm exec vitest run --project server "$TEST" >"/tmp/swarm-session-routing-mutant-$1.log" 2>&1; }
caught=0
errors=0
mutate() { # name, file, old, new
  local name=$1 file=$2
  cp "$file" "$file.orig"
  if ! OLD="$3" NEW="$4" python3 - "$file" <<'PY'
import os, sys
p = sys.argv[1]; s = open(p).read(); old = os.environ['OLD']; new = os.environ['NEW']
if s.count(old) != 1:
    sys.exit(3)
open(p, 'w').write(s.replace(old, new))
PY
  then
    echo "MUTANT ERROR: $name (anchor not found once in $file)"
    errors=$((errors + 1))
    mv "$file.orig" "$file"
    return
  fi
  if run "$name"; then echo "MUTANT SURVIVED: $name (log /tmp/swarm-session-routing-mutant-$name.log)"; else echo "caught: $name"; caught=$((caught + 1)); fi
  mv "$file.orig" "$file"
}
mutate events-dropped server/features/engines/peer-turn.ts \
  "      turn.push(event);
      if (event.type === 'cost' && !stopping) {" \
  "      if (event.type !== 'text.delta') turn.push(event);
      if (event.type === 'cost' && !stopping) {"
mutate below-direct-accepted server/features/sessions/runs-on.ts \
  "      await askPeer(services, candidate, engine, folder);" \
  "      void askPeer;"
mutate moved-without-approval packages/agent-runtime/src/tools/agents/swarm.ts \
  "      readOnly: false,
      effect: 'execute',
      tier: 3,
      target: (input) => \`run this session on" \
  "      readOnly: true,
      effect: 'execute',
      tier: 3,
      target: (input) => \`run this session on"
mutate folders-below-direct server/features/swarm/engines-host.ts \
  "    if (method === 'engine.folders') {
      await this.#allowed(peer);" \
  "    if (method === 'engine.folders') {"
echo "mutants caught: $caught/4 (errors: $errors)"
[ "$caught" -eq 4 ] && [ "$errors" -eq 0 ]
