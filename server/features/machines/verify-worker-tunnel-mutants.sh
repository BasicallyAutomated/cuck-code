#!/usr/bin/env bash
# The worker tunnel's mutants (ledger A5.38): each one must make its test fail. The files are restored after each run,
# whatever happens. Run from anywhere, through the memory gate (heavy).
#   1. door-ignores-accepting: a tunnel opens while Accept workers is off (verify-worker-tunnel § 5).
#   2. door-serves-swarm-peer: the door is given the LAN listener's peer endpoints (verify-worker-tunnel § 3).
#   3. credit-overrun-accepted: down bytes past the app's grant are taken (hub-tunnel.test.ts).
#   4. tunnel-without-capability: the app serves tunnels on a link that did not agree `hubWorkerTunnel`
#      (verify-worker-tunnel § 6).
#   5. new-stream-keeps-tunnels: a new stream leaves the old stream's tunnels open (hub-tunnel.test.ts).
#   6. queue-unbounded: the up queue counts only the agent's grant, not its own bytes (hub-tunnel.test.ts).
#   7. lost-batch-keeps-tunnels: a batch that did not go up leaves its tunnels open (hub-tunnel.test.ts).
#   8. door-no-handshake-deadline: a tunnel that never shakes hands is kept (tunnel-door.test.ts).
#   9. door-no-idle: the door keeps no idle time (tunnel-door.test.ts).
#  10. connected-every-time: every reconnect writes a `machine.connected` event (verify-worker-tunnel § 5).
set -u
cd "$(dirname "$0")/../../.."
VERIFY=server/features/machines/verify-worker-tunnel.test.ts
UNIT=server/features/machines/hub-tunnel.test.ts
DOOR=server/features/machines/tunnel-door.test.ts
LOGS="${TMPDIR:-/tmp}"
caught=0
mutate() { # name, test, then file/old/new triples
  local name=$1 test=$2
  shift 2
  local files=()
  local args=("$@")
  for ((i = 0; i < ${#args[@]}; i += 3)); do
    local file=${args[i]}
    [ -f "$file.orig" ] || { cp "$file" "$file.orig"; files+=("$file"); }
    OLD="${args[i + 1]}" NEW="${args[i + 2]}" python3 - "$file" <<'PY'
import os, sys
p = sys.argv[1]; s = open(p).read(); old = os.environ['OLD']; new = os.environ['NEW']
assert s.count(old) == 1, f'mutant anchor not found once in {p}'
open(p, 'w').write(s.replace(old, new))
PY
  done
  if SERVER_TEST_POSTGRES=off pnpm exec vitest run --project server "$test" >"$LOGS/worker-tunnel-mutant-$name.log" 2>&1; then
    echo "MUTANT SURVIVED: $name (log $LOGS/worker-tunnel-mutant-$name.log)"
  else
    echo "caught: $name"
    caught=$((caught + 1))
  fi
  for file in "${files[@]}"; do mv "$file.orig" "$file"; done
}
mutate door-ignores-accepting "$VERIFY" server/features/machines/hub-tunnel.ts \
  "    if (!this.#options.accepting()) {
      refuse('not-accepting');
      return;
    }
" ""
mutate door-serves-swarm-peer "$VERIFY" \
  server/features/machines/module.ts \
  "import { createWorkerGateway, type WorkerGatewayRunner, type WorkerGatewayStatus } from './gateway.ts';" \
  "import { createWorkerGateway, deviceRouteHandlers, type WorkerGatewayRunner, type WorkerGatewayStatus } from './gateway.ts';" \
  server/features/machines/module.ts \
  "      handlers: tunnelDeviceRoutes(() => engineUrl, endpoint)," \
  "      handlers: deviceRouteHandlers({ engineUrl: () => engineUrl, endpoint, peerEndpoints: () => new Map([...peerEndpoints].map(([path, peer]) => [path, peer.endpoint])), clientOf: () => undefined }),"
mutate credit-overrun-accepted "$UNIT" server/features/machines/hub-tunnel.ts \
  "        if (frame.seq !== tunnel.downSeq + 1 || tunnel.endedDown || !tunnel.down.spend(bytes.byteLength)) {" \
  "        if (frame.seq !== tunnel.downSeq + 1 || tunnel.endedDown) {"
mutate tunnel-without-capability "$VERIFY" server/features/app-link/runner.ts \
  "            shake.capabilities.includes('hubWorkerTunnel')," \
  "            true,"
mutate new-stream-keeps-tunnels "$UNIT" server/features/machines/hub-tunnel.ts \
  "    this.#closeAll('link', false);
    this.#queue.length = 0;" \
  "    if (send === null) this.#closeAll('link', false);
    this.#queue.length = 0;"
mutate queue-unbounded "$UNIT" server/features/machines/hub-tunnel.ts \
  "QUEUED_PER_TUNNEL - tunnel.queued, QUEUED_TOTAL - this.#queuedTotal);" \
  "Number.MAX_SAFE_INTEGER);"
mutate lost-batch-keeps-tunnels "$UNIT" server/features/machines/hub-tunnel.ts \
  "        if (lost) this.#closeNamed(batch);" \
  "        if (lost) void batch;"
mutate door-no-handshake-deadline "$DOOR" server/features/machines/tunnel-door.ts \
  "      deadline(socket, 'handshake', handshakeMs);" \
  ""
mutate door-no-idle "$DOOR" server/features/machines/tunnel-door.ts \
  "  const idleMs = options.timeouts?.idleMs ?? APP_LINK_WORKER_TUNNEL_IDLE_MS;" \
  "  const idleMs = 0;"
mutate connected-every-time "$VERIFY" server/features/machines/module.ts \
  "          if ((previous ?? (await lastConnectedRoute(db, machineId))) === route.route) return;" \
  "          void previous;"
echo "caught $caught of 10"
[ "$caught" -eq 10 ]
