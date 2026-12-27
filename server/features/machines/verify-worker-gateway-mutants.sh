#!/usr/bin/env bash
# L.18's mutants: each one must make server/features/machines/verify-worker-gateway.test.ts fail. The files are
# restored after each run, whatever happens. Run from the repository root, through the memory gate (heavy or rq).
#   1. cookie-demanded-of-workers: the gateway lets a worker's socket through only with the LAN page's cookie.
#   2. pin-unchecked: the worker no longer compares the certificate it was presented with its pin.
#   3. accept-workers-ignored: the worker endpoint lets workers in whatever the Accept workers switch says.
set -u
cd "$(dirname "$0")/../../.."
TEST=server/features/machines/verify-worker-gateway.test.ts
run() { SERVER_TEST_POSTGRES=off pnpm exec vitest run --project server "$TEST" >"/tmp/worker-gateway-mutant-$1.log" 2>&1; }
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
  if run "$name"; then echo "MUTANT SURVIVED: $name (log /tmp/worker-gateway-mutant-$name.log)"; else echo "caught: $name"; caught=$((caught + 1)); fi
  mv "$file.orig" "$file"
}
mutate cookie-demanded-of-workers server/features/machines/gateway.ts \
  "    if (!isDeviceRoute(req.url ?? '/', req.method ?? 'GET', true, new Set(peers.keys()))) {" \
  "    if (!isDeviceRoute(req.url ?? '/', req.method ?? 'GET', true, new Set(peers.keys())) || !(req.headers.cookie ?? '').includes('cuck_lan=')) {"
mutate pin-unchecked packages/cli/src/worker/connection.ts \
  "        if (!pinMatches(response.socket, pin)) {" \
  "        if (pin === '' && !pinMatches(response.socket, pin)) {"
mutate accept-workers-ignored server/features/machines/module.ts \
  "        if (!gatewayState.acceptWorkers()) return { ok: false, reason: 'not_accepting' };" \
  "        if (gatewayState === undefined) return { ok: false, reason: 'not_accepting' };"
echo "mutants caught: $caught/3"
[ "$caught" -eq 3 ]
