#!/usr/bin/env bash
# The LAN page's sign-ins across a restart: each mutant must make server/features/lan/verify-lan-sessions.test.ts fail.
# The files are restored after each run, whatever happens. Run from the repository root, through the memory gate
# (heavy or rq).
#   1. kept-in-memory: the sign-ins kept in memory again (the gateway's Map before 2026-11-23): a restart signs out.
#   2. app-password-keeps-sign-ins: a password set in the app leaves the sign-ins standing.
#   3. expired-accepted: a sign-in past its 30 days still opens the page.
#   4. token-stored: the cookie's token stored as is, not its SHA-256.
#   5. page-off-keeps-sign-ins: turning the page off leaves them standing.
#   6. network-keeps-sign-ins: the page turning itself off on another network leaves them standing.
#   7. plain-http-keeps-sign-ins: turning plain HTTP on or off leaves them standing.
#   8. reset-rehashes: a start-up reset to the stored password re-hashes it (and so signs everyone out at each start).
#   9. read-in-flight-caches: a read overtaken by a sign-out caches the ended sign-in.
set -u
cd "$(dirname "$0")/../../.."
TEST=server/features/lan/verify-lan-sessions.test.ts
MOD=server/features/lan/module.ts
CTL=server/core/lan/controller.ts
SES=server/core/lan/sessions.ts
run() { pnpm exec vitest run --project server "$TEST" >"/tmp/lan-sessions-mutant-$1.log" 2>&1; }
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
  if run "$name"; then echo "MUTANT SURVIVED: $name (log /tmp/lan-sessions-mutant-$name.log)"; else echo "caught: $name"; caught=$((caught + 1)); fi
  mv "$file.orig" "$file"
}
mutate kept-in-memory "$MOD" \
  "import { createLanSessions } from '../../core/lan/sessions.ts';" \
  "import { createLanSessions, memoryLanSessionRows } from '../../core/lan/sessions.ts';" \
  '        rows: databaseLanSessionRows(services.db),' \
  '        rows: (void databaseLanSessionRows, memoryLanSessionRows()),'
mutate app-password-keeps-sign-ins "$CTL" \
  '        if (signOut) await sessions.removeAll();' \
  '        void signOut;'
mutate expired-accepted "$SES" \
  '      if (entry.expiresAt <= at) {' \
  '      if (entry.expiresAt <= at && at < 0) {' \
  '      return rows.deleteExpired(at);' \
  '      return rows.deleteExpired(0);'
mutate token-stored "$SES" \
  "  return createHash('sha256').update(token).digest('hex');" \
  '  return token;'
mutate page-off-keeps-sign-ins "$CTL" \
  $'          (state.enabled && !next.enabled) ||\n' \
  ''
mutate network-keeps-sign-ins "$CTL" \
  $'    await sessions.removeAll();\n    save({ ...state, enabled: false });' \
  '    save({ ...state, enabled: false });'
mutate plain-http-keeps-sign-ins "$CTL" \
  $'          next.plainHttp !== state.plainHttp ||\n          next.interfaceName !== state.interfaceName;' \
  '          next.interfaceName !== state.interfaceName;'
mutate reset-rehashes "$CTL" \
  'if (stored !== null && (await verifyPassword(startup.password, stored))) {' \
  "if (stored === 'never' && (await verifyPassword(startup.password, stored))) {"
mutate read-in-flight-caches "$SES" \
  '        if (generation !== before) {' \
  '        if (generation !== before && tries < 0) {'
echo "mutants caught: $caught/$total"
[ "$caught" -eq "$total" ]
