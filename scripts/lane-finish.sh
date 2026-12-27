#!/usr/bin/env bash
# lane-finish — the MECHANICAL half of a W2 lane's finishing pass (W2 plan § 6.1). A lane runs it before
# it says "ready"; the merge agent runs it again before merging into integ-w2. It runs no node, tsc or tests (T1 is
# the lane's own rq runs); it checks what can be checked from git and the lane's ledger fragment.
#
# Usage: scripts/lane-finish.sh <lane> [--base integ-w2]        (<lane>: cc8, cc9, ..., ar6, ...)
#
# Checks (PASS / FAIL each; exit 0 only when none failed):
#   1. In the lane's own worktree on cc/<lane>, nothing uncommitted.
#   2. A merge of the base would be clean at HEAD (git merge-tree; nothing is written).
#   3. No integrator-owned file in the lane's commits: LEDGER.md, CHANGELOG.md, docs/openapi.json, docs/map/**,
#      licenses/**, a package.json "version", and, for every lane but the contract lanes (cc8 in W2, cc27 in W3
#      round 2), packages/agent-runtime/src/{types,ports}.ts and packages/tool-host/src/protocol/version.ts (the one
#      owner of the runtime contract and the tool-host protocol version at a time).
#   4. The ledger fragment $W2_LEDGER_DIR/<lane>.md (default: the lead's folder $RIG_LEAD_DIR/<repo>-lead/w2-ledger
#      (scripts/private-infra-rigs.ts), <repo> the main checkout's folder name) has
#      DONE / PARTIAL / INTAKE / BUGS NEXT DOOR; every DONE line names one of THIS lane's commits and a proof;
#      every PARTIAL line says "blocked on".
#   5. The flaky-test quarantine (scripts/flaky-quarantine.json, docs/ci-shards.md § Flaky tests): every entry the lane
#      adds or changes is named by its id in the ledger fragment and has not expired. (The full schema check, evidence,
#      cause, 14-day expiry, duplicates, is a unit test: the lane's own `pnpm test` runs it.) A NOTE names each
#      quarantined test file the lane changed, so a fix also removes its entry.
set -uo pipefail

LANE="${1:-}"; shift || true
[[ "$LANE" =~ ^[a-z]+[0-9a-z-]*$ ]] || { echo "usage: scripts/lane-finish.sh <lane> [--base integ-w2]" >&2; exit 2; }
BASE=integ-w2
while [ $# -gt 0 ]; do
  case "$1" in
    --base) BASE="$2"; shift 2 ;;
    *) echo "lane-finish: unknown option $1" >&2; exit 2 ;;
  esac
done
ROOT="$(git rev-parse --show-toplevel)" || exit 2
# The lead's scratch folder is named after the repository (its main checkout, whichever worktree this runs in).
REPO_NAME="$(basename "$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")")"
if [ -z "${W2_LEDGER_DIR:-}" ] && [ -z "${RIG_LEAD_DIR:-}" ]; then
  RIG_SH=$(node "$ROOT/scripts/private-infra-rigs.ts" --sh) || { echo "lane-finish: cannot resolve the rig names" >&2; exit 2; }
  eval "$RIG_SH"
fi
FRAG_DIR="${W2_LEDGER_DIR:-${RIG_LEAD_DIR}/${REPO_NAME}-lead/w2-ledger}"
cd "$ROOT" || exit 2
FAILS=0
pass() { echo "PASS  $*"; }
fail() { echo "FAIL  $*"; FAILS=$((FAILS + 1)); }

BR="$(git rev-parse --abbrev-ref HEAD)"
case "$BR" in main|integ|integ-w*) echo "refusing: $BR is not a lane branch (run in the lane's own worktree)" >&2; exit 2 ;; esac
[ "$BR" = "cc/$LANE" ] && pass "on branch cc/$LANE" || fail "on branch $BR, expected cc/$LANE"
if [ -n "$(git status --porcelain --untracked-files=normal)" ]; then
  fail "uncommitted changes:"; git status --short | head -20 | sed 's/^/        /'
else pass "nothing uncommitted"; fi

git rev-parse --verify -q "$BASE" >/dev/null || { fail "no base $BASE"; exit 1; }
MB="$(git merge-base "$BASE" HEAD)"
if git merge-tree --write-tree --quiet "$BASE" HEAD >/dev/null 2>&1; then pass "merging $BASE is clean"
else fail "merging $BASE conflicts: git merge $BASE in the lane and resolve it there"; fi

CHANGED="$(git diff --name-only "$MB" HEAD)"
OWNED='^(LEDGER\.md|CHANGELOG\.md|docs/openapi\.json|docs/map/.*|licenses/.*)$'
if [ "$LANE" != cc8 ] && [ "$LANE" != cc27 ]; then
  OWNED='^(LEDGER\.md|CHANGELOG\.md|docs/openapi\.json|docs/map/.*|licenses/.*|packages/agent-runtime/src/(types|ports)\.ts|packages/tool-host/src/protocol/version\.ts)$'
fi
bad="$(echo "$CHANGED" | grep -E "$OWNED")"
[ -z "$bad" ] && pass "no integrator-owned file changed" || { fail "integrator-owned files changed:"; echo "$bad" | sed 's/^/        /'; }
vers="$(git diff -U0 "$MB" HEAD -- '*package.json' | grep -E '^[+-]\s*"version"\s*:' || true)"
[ -z "$vers" ] && pass "no package version changed" || { fail "package versions are CC-INT's:"; echo "$vers" | sed 's/^/        /'; }

LF="$FRAG_DIR/$LANE.md"
if [ ! -f "$LF" ]; then fail "no ledger fragment $LF"
else
  miss=""; for s in DONE PARTIAL INTAKE "BUGS NEXT DOOR"; do grep -qE "^#+ *$s|^$s:" "$LF" || miss="$miss [$s]"; done
  [ -z "$miss" ] && pass "ledger fragment has its four sections" || fail "ledger fragment lacks$miss"
  python3 - "$LF" "$MB" <<'PY' && pass "every DONE line names a commit of this lane and a proof; every PARTIAL names its blocker" || fail "ledger fragment lines (above)"
import re, subprocess, sys
text = open(sys.argv[1]).read(); mb = sys.argv[2]
sec = None; ok = True
def anc(a, b):
    return subprocess.run(["git", "merge-base", "--is-ancestor", a, b], capture_output=True).returncode == 0
for line in text.splitlines():
    m = re.match(r"^#+\s*(DONE|PARTIAL|INTAKE|BUGS NEXT DOOR)|^(DONE|PARTIAL|INTAKE|BUGS NEXT DOOR):", line)
    if m: sec = m.group(1) or m.group(2); continue
    if not line.lstrip().startswith("- "): continue
    if sec == "DONE":
        mine = [s for s in re.findall(r"\b[0-9a-f]{7,40}\b", line) if anc(s, "HEAD") and not anc(s, mb)]
        if not mine: ok = False; print(f"        DONE without a commit of this lane: {line[:120]}")
        if not re.search(r"(verify|\.test\.|proof|walk|conformance|check:)", line): ok = False; print(f"        DONE without a proof: {line[:120]}")
    if sec == "PARTIAL" and "blocked on" not in line:
        ok = False; print(f"        PARTIAL without 'blocked on': {line[:120]}")
sys.exit(0 if ok else 1)
PY
fi

QF=scripts/flaky-quarantine.json
if echo "$CHANGED" | grep -qx "$QF"; then
  if python3 - "$QF" "$MB" "$LF" <<'PY'; then pass "quarantine entries the lane added or changed are in its ledger fragment and current"
import datetime, json, os, subprocess, sys
qf, mb, lf = sys.argv[1:4]
today = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
try:
    new = json.load(open(qf)).get("entries", [])
except Exception as error:
    print(f"        {qf} does not parse: {error}"); sys.exit(1)
old_text = subprocess.run(["git", "show", f"{mb}:{qf}"], capture_output=True, text=True).stdout
try:
    old = {e.get("id"): e for e in json.loads(old_text).get("entries", [])} if old_text else {}
except Exception:
    old = {}
frag = open(lf).read() if os.path.isfile(lf) else ""
ok = True
for entry in new:
    if old.get(entry.get("id")) == entry:
        continue
    if str(entry.get("id")) not in frag:
        ok = False; print(f"        quarantine entry {entry.get('id')} is not named in the ledger fragment")
    if str(entry.get("expires", "")) < today:
        ok = False; print(f"        quarantine entry {entry.get('id')} has expired ({entry.get('expires')})")
sys.exit(0 if ok else 1)
PY
  else fail "quarantine entries (above)"; fi
fi
if [ -f "$QF" ]; then
  python3 - "$QF" "$CHANGED" <<'PY'
import json, sys
try:
    entries = json.load(open(sys.argv[1])).get("entries", [])
except Exception:
    entries = []
changed = set(sys.argv[2].split())
for entry in entries:
    if entry.get("file") in changed:
        print(f"NOTE  the lane changed {entry['file']}, quarantined as {entry.get('id')}: if the change fixes it, remove the entry")
PY
fi

echo "== lane-finish $LANE: $FAILS failed"
[ "$FAILS" = 0 ]
