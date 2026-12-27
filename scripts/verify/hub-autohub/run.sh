#!/usr/bin/env bash
# verify-hub-pairing's AutoHUB leg (ledger P.1): boots an AutoHUB server from an AutoHUB checkout with its OpenID
# Connect provider on (H.1), runs ./driver.mts there (a registered client, a person, that person's browser), then this
# repo's verify against it (scripts/verify/hub-pairing.ts --leg autohub). Everything it starts is stopped on exit.
#
#   scripts/verify/hub-autohub/run.sh <autohub checkout>
#
# The checkout needs its dependencies and a lane database named in both its .env files (AutoHUB's
# scripts/ah-lane-db.sh <lane>); never the checkout another session works in. Run the whole script through the memory gate (heavy, about 12 GB): the server, the
# driver and the vitest process share it, on the machine whose Postgres holds the lane database.
set -euo pipefail
AH=$(cd "${1:?usage: run.sh <autohub checkout>}" && pwd)
CC=$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)
# Node 24 on PATH (NODE_BIN: a directory to put first, when the shell's default is older).
[ -n "${NODE_BIN:-}" ] && export PATH="$NODE_BIN:$PATH"
OUT=$(mktemp -d)
DRIVER="$AH/apps/server/src/scripts/cc-hub-driver.ts"
PIDS=()
cleanup() {
  for pid in "${PIDS[@]}"; do kill -- "-$pid" 2>/dev/null || kill "$pid" 2>/dev/null || true; done
  rm -f "$DRIVER"
  echo "run.sh: logs in $OUT"
}
trap cleanup EXIT

PORT=$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
OIDC_SIGNING_KEY=$(openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 2>/dev/null)
export OIDC_SIGNING_KEY PUBLIC_BASE_URL=https://ah.verify.test
cp "$CC/scripts/verify/hub-autohub/driver.mts" "$DRIVER"

(cd "$AH/apps/server" && SERVER_PORT="$PORT" SERVER_HOST=127.0.0.1 exec setsid node --import tsx src/index.ts) \
  > "$OUT/boot.log" 2>&1 &
PIDS+=($!)
for _ in $(seq 1 150); do
  curl -fsS "http://127.0.0.1:$PORT/health" > "$OUT/health.json" 2>/dev/null && break
  kill -0 "${PIDS[0]}" 2>/dev/null || { echo "run.sh: the AutoHUB server exited"; tail -40 "$OUT/boot.log"; exit 1; }
  sleep 2
done
curl -fsS "http://127.0.0.1:$PORT/.well-known/openid-configuration" > "$OUT/discovery.json" \
  || { echo "run.sh: no OIDC discovery (is H.1 in this tree, and the key set?)"; tail -40 "$OUT/boot.log"; exit 1; }
echo "run.sh: AutoHUB booted on 127.0.0.1:$PORT; issuer $(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["issuer"])' "$OUT/discovery.json")"
grep -m1 -o "OIDC provider registered" "$OUT/boot.log" || true

(cd "$AH/apps/server" && AH_ORIGIN="http://127.0.0.1:$PORT" CC_HUB_FIXTURE="$OUT/fixture.json" \
  exec setsid node --import tsx src/scripts/cc-hub-driver.ts) > "$OUT/driver.log" 2>&1 &
PIDS+=($!)
for _ in $(seq 1 90); do
  [ -s "$OUT/fixture.json" ] && break
  kill -0 "${PIDS[1]}" 2>/dev/null || { echo "run.sh: the driver exited"; tail -40 "$OUT/driver.log"; exit 1; }
  sleep 2
done
cat "$OUT/driver.log"

cd "$CC"
CC_HUB_FIXTURE="$OUT/fixture.json" node scripts/verify/hub-pairing.ts --leg autohub
