#!/usr/bin/env bash
# L.17's mutants and its negative control: each one must make server/features/lan/verify-lan-page.test.ts fail. The
# files are restored after each run, whatever happens. Run from the repository root, through the memory gate (heavy or
# rq).
#   1. bridge-auto-picked: the controller takes the first private address again (A1.20's old rule), Docker first.
#   2. stays-on-after-network-change: the fingerprint ignores the network, so a move to another one goes unseen.
#   3. preview-forwards-cookie: the preview origin passes the phone's LAN-page cookie on to the engine.
#   4. redirect-follows-host: plain HTTP is redirected to the request's Host header, not the bound address.
#   5. sign-in-redirected: a sign-in (or the page's own password change) posted over plain HTTP is redirected (the
#      browser re-sends the password), not refused before it is read.
#   6. another-certificate: the LAN page presents a certificate other than the one the worker gateway pins.
#   N. negative control, pre-change: the LAN page as it was before TLS (adbdc710's gateway, controller, preview, state
#      and module), whose sign-in over plain HTTP is accepted. Only the sign-in test runs (it sets itself up).
set -u
cd "$(dirname "$0")/../../.."
TEST=server/features/lan/verify-lan-page.test.ts
NET=server/core/lan/network.ts
PRV=server/core/lan/preview.ts
TLS=server/core/lan/tls.ts
MAC=server/features/machines/module.ts
# The last commit before TLS (0ae09fec added it): integ-w4 itself has carried TLS since it merged.
BASE=${PRE_CHANGE_REF:-adbdc710}
run() { pnpm exec vitest run --project server "$TEST" "${@:2}" >"/tmp/lan-mutant-$1.log" 2>&1; }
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
  if run "$name"; then echo "MUTANT SURVIVED: $name (log /tmp/lan-mutant-$name.log)"; else echo "caught: $name"; caught=$((caught + 1)); fi
  mv "$file.orig" "$file"
}
mutate bridge-auto-picked "$NET" \
  '  const candidates = list.filter((i) => i.private && !i.virtual);' \
  '  const candidates = list.filter((i) => i.private).slice(0, 1);'
mutate stays-on-after-network-change "$NET" \
  '  return `${iface.name}|${iface.network}`;' \
  '  return iface.name;'
mutate preview-forwards-cookie "$PRV" \
  "      name === 'cookie' || name === 'authorization' ||" \
  "      name === 'authorization' ||"
mutate redirect-follows-host "$TLS" \
  'location: `${origin}${path}${query}`' \
  'location: `https://${req.headers.host ?? ""}${path}${query}`'
mutate sign-in-redirected "$TLS" \
  '  if (path === null || path === LOGIN_PATH || path === PASSWORD_PATH) return '"'refuse'"';' \
  '  if (path === null) return '"'refuse'"';' \
  "  return method === 'GET' || method === 'HEAD' ? 'redirect' : 'refuse';" \
  "  return 'redirect';"
mutate another-certificate "$MAC" \
  "import { gatewayStateStore, type GatewayStateStore } from './gateway-state.ts';" \
  "import { gatewayStateStore, type GatewayStateStore } from './gateway-state.ts';
import { makeGatewayCertificate } from './certificate.ts';" \
  "provideLanCertificate(app, () => ({ ...gatewayState.certificate(app.config.APP_NAME, app.now()), source: 'app' }));" \
  "provideLanCertificate(app, () => ({ ...makeGatewayCertificate(app.config.APP_NAME, app.now()), source: 'app' }));"

# The negative control: the pre-change LAN page accepts a sign-in over plain HTTP, so the sign-in test must fail.
total=$((total + 1))
PRE=(server/core/lan/gateway.ts server/core/lan/controller.ts server/core/lan/preview.ts server/core/lan/state.ts server/features/lan/module.ts)
for f in "${PRE[@]}"; do cp "$f" "$f.orig"; git show "$BASE:$f" >"$f"; done
if run pre-change -t 'sign-in sent over plain HTTP'; then
  echo "NEGATIVE CONTROL PASSED (it must fail): pre-change (log /tmp/lan-mutant-pre-change.log)"
elif grep -q "1 failed" /tmp/lan-mutant-pre-change.log; then
  echo "caught: pre-change (the old page accepted the sign-in over HTTP)"
  caught=$((caught + 1))
else
  echo "NEGATIVE CONTROL INCONCLUSIVE: pre-change did not fail on the assertion (log /tmp/lan-mutant-pre-change.log)"
fi
for f in "${PRE[@]}"; do mv "$f.orig" "$f"; done
echo "mutants caught: $caught/$total"
[ "$caught" -eq "$total" ]
