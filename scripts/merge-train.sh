#!/usr/bin/env bash
# merge-train — W2's batched integration (W2 plan § 6.2-6.5): merge 2-4 finished lanes onto a candidate branch, run ONE
# T2 over the batch, fast-forward the base on green, and on red find the culprit lane (suspect first, then a first-parent
# bisect) and rebuild the batch without it. It is built over scripts/t2.sh (the gate) and scripts/lane-finish.sh (the
# lane's own readiness check); everything it runs is a command string you can override, so the proof can plant failures.
#
# Usage: scripts/merge-train.sh [--base integ-w2] [--n <id>] [--base-worktree <dir>] <lane-branch>...
#        scripts/merge-train.sh --resume --n <id>      (after fixing the integrator commit in the candidate worktree)
#   lane branches are given in dependency order, e.g. cc/ar6 cc/cc9. At most 4 per batch.
#
# Commands (env; each runs through `bash -c` in the candidate worktree, so route heavy ones through rq/heavy):
#   T2_CMD      the gate over the candidate. Default: bash scripts/t2.sh --base "$BASE" --rev "$REV".
#               It must print a line "FAIL <file>" per failing test file (vitest's own summary does).
#   RETEST_CMD  re-runs ONLY the given files ("$@"); exit 0 = green. Default: ${RQ:-rq} run ... vitest run "$@".
#   WHY_CMD     optional: prints the import chain of one file (scripts/affected.ts --why); sharpens the suspect.
#   INTEG_CMD   optional: the integrator step (@gen aggregators, openapi, map, versions). Its changes become the LAST
#               commit on the chain, "chore(integ): batch <n>", so a bad fold is found as the integrator's own.
#   OWNED_RE    integrator-owned path regex (default: lane-finish.sh's list plus any schema.prisma).
# Exit: 0 landed (base fast-forwarded) | 1 refused (batch rules) | 2 usage | 3 the integrator commit is the culprit
#       (fix it in the candidate worktree, then --resume) | 4 the base itself is red (nobody blamed) | 5 no lane left.
set -uo pipefail

BASE=integ-w2 N='' RESUME=0 BASE_WT='' LANES=()
while [ $# -gt 0 ]; do
  case "$1" in
    --base) BASE=$2; shift 2 ;;
    --n) N=$2; shift 2 ;;
    --base-worktree) BASE_WT=$2; shift 2 ;;
    --resume) RESUME=1; shift ;;
    -*) echo "merge-train: unknown option $1" >&2; exit 2 ;;
    *) LANES+=("$1"); shift ;;
  esac
done
N=${N:-$(date +%Y%m%d-%H%M%S)}
REPO=$(git rev-parse --show-toplevel) || exit 2
COMMON=$(git -C "$REPO" rev-parse --path-format=absolute --git-common-dir)
STATE="$COMMON/merge-train"; WT="$STATE/cand-$N"; CAND="cand/$N"; REPORT="$STATE/report-$N.txt"; MAP="$STATE/$N.lanes"
mkdir -p "$STATE"
T2_CMD=${T2_CMD:-'bash scripts/t2.sh --base "$BASE" --rev "$REV"'}
RETEST_CMD=${RETEST_CMD:-'${RQ:-rq} run --class linux --tier T2 --mem 8 --name train --cwd "$PWD" -- pnpm exec vitest run "$@"'}
OWNED_RE=${OWNED_RE:-'(^|/)schema\.prisma$|^(LEDGER\.md|CHANGELOG\.md|docs/openapi\.json|docs/map/.*|licenses/.*)$|^packages/agent-runtime/src/(types|ports)\.ts$|^packages/tool-host/src/protocol/version\.ts$'}
export BASE

say() { echo "merge-train: $*"; }
note() { echo "$*" >> "$REPORT"; echo "$*"; }
g() { git -C "$WT" "$@"; }

# retest <log> <files...>: only files that exist at the checked-out state count; none left = vacuously green.
retest() {
  local log=$1; shift; local f ex=()
  for f in "$@"; do [ -e "$WT/$f" ] && ex+=("$f"); done
  [ ${#ex[@]} -gt 0 ] || { echo "(no failing file exists at this state)" > "$log"; return 0; }
  RUNS=$((RUNS + 1))
  ( cd "$WT" && bash -c "$RETEST_CMD" retest "${ex[@]}" ) > "$log" 2>&1
}

owned_touch() { # lane: integrator-owned paths its own commits touch (non-contract lanes also refuse the contract files)
  local lane=$1 mb re=$OWNED_RE
  mb=$(git -C "$REPO" merge-base "$BASE" "$lane") || return 0
  [ "${lane#cc/}" = cc8 ] && re='(^|/)schema\.prisma$|^(LEDGER\.md|CHANGELOG\.md|docs/openapi\.json|docs/map/.*|licenses/.*)$'
  git -C "$REPO" diff --name-only "$mb" "$lane" | grep -E "$re"
}

build() { # lanes... -> candidate worktree with one merge commit per lane, then the integrator commit
  : > "$MAP"; DROPPED=()
  git -C "$REPO" worktree remove --force "$WT" 2>/dev/null; rm -rf "$WT"
  git -C "$REPO" branch -D "$CAND" >/dev/null 2>&1
  git -C "$REPO" worktree add -q -B "$CAND" "$WT" "$BASE" || return 2
  local lane
  for lane in "$@"; do
    if g merge -q --no-ff -m "merge: $lane" "$lane" >/dev/null 2>&1; then
      echo "$lane $(g rev-parse HEAD)" >> "$MAP"
    else
      g merge --abort >/dev/null 2>&1; g reset -q --hard HEAD
      DROPPED+=("$lane"); note "DROPPED $lane: merge conflicts beyond the trivial; its conflicting hunks go back to the lane"
    fi
  done
  if [ -n "${INTEG_CMD:-}" ]; then
    ( cd "$WT" && bash -c "$INTEG_CMD" ) > "$STATE/integ-$N.log" 2>&1 || { note "INTEGRATOR step failed: see $STATE/integ-$N.log"; return 3; }
    if [ -n "$(g status --porcelain)" ]; then g add -A && g commit -q -m "chore(integ): batch $N"; fi
  fi
  return 0
}

t2() { # -> 0 green; FAILING holds the files of a red run
  ( cd "$WT" && REV=$(git rev-parse HEAD) bash -c "$T2_CMD" ) > "$STATE/t2-$N.log" 2>&1 && return 0
  FAILING=$(sed -nE 's/^[^A-Za-z]*(FAIL|FAILED)[: ]+([^ >]+\.(test|spec)\.[A-Za-z]+).*/\2/p' "$STATE/t2-$N.log" | sort -u)
  return 1
}

lane_of() { awk -v s="$1" '$2 == s {print $1}' "$MAP"; }

suspect_first() { # -> 0 and sets CULPRIT when reverting one suspect lane turns the failing files green
  local lane sha chain f paths why
  chain=$(echo "$FAILING")
  if [ -n "${WHY_CMD:-}" ]; then for f in $FAILING; do chain+=$'\n'$(cd "$WT" && bash -c "$WHY_CMD" why "$f" 2>/dev/null); done; fi
  while read -r lane sha; do
    paths=$(g diff --name-only "$sha^1" "$sha")
    grep -qxFf <(echo "$chain" | sed '/^$/d') <(echo "$paths") || continue
    g checkout -q -B "scratch/$N" "$CAND" && g revert -q -m 1 --no-edit "$sha" >/dev/null 2>&1 || { g revert --abort >/dev/null 2>&1; continue; }
    if retest "$STATE/suspect-$N.log" $FAILING; then CULPRIT=$lane; CULPRIT_SHA=$sha; g checkout -q --detach "$CAND"; return 0; fi
    g checkout -q --detach "$CAND"
  done < "$MAP"
  return 1
}

bisect_chain() { # first-parent binary search; sets CULPRIT / CULPRIT_SHA (a lane merge or the integrator commit)
  local list lo hi mid
  mapfile -t list < <(g rev-list --first-parent --reverse "$BASE..$CAND")
  g checkout -q --detach "$BASE"
  if ! retest "$STATE/base-$N.log" $FAILING; then BASE_RED=1; return 1; fi
  lo=0; hi=$((${#list[@]} - 1))
  while [ "$lo" -lt "$hi" ]; do
    mid=$(((lo + hi) / 2)); g checkout -q --detach "${list[$mid]}"
    if retest "$STATE/bisect-$N.log" $FAILING; then lo=$((mid + 1)); else hi=$mid; fi
  done
  CULPRIT_SHA=${list[$lo]}
  if [ "$(g log -1 --format=%s "$CULPRIT_SHA")" = "chore(integ): batch $N" ]; then CULPRIT=INTEGRATOR; else CULPRIT=$(lane_of "$CULPRIT_SHA"); fi
  g checkout -q --detach "$CAND"
}

land() { # fast-forward the base from the green candidate, then drop the candidate
  local sha; sha=$(g rev-parse HEAD)
  [ -n "$BASE_WT" ] || BASE_WT=$(git -C "$REPO" worktree list --porcelain | awk -v b="refs/heads/$BASE" '/^worktree /{w=$2} $1=="branch" && $2==b {print w}')
  if [ -n "$BASE_WT" ]; then git -C "$BASE_WT" merge -q --ff-only "$sha" || return 1
  else git -C "$REPO" fetch -q . "$CAND:$BASE" || return 1; fi
  git -C "$REPO" worktree remove --force "$WT"; git -C "$REPO" branch -D "$CAND" "scratch/$N" >/dev/null 2>&1
  note "LANDED: $BASE is now $(git -C "$REPO" rev-parse --short "$BASE")"
}

RUNS=0 CULPRIT='' CULPRIT_SHA='' BASE_RED=0 FAILING=''
: > "$REPORT"

if [ "$RESUME" = 1 ]; then
  [ -d "$WT" ] || { say "no candidate worktree for batch $N" >&2; exit 2; }
  if t2; then land; exit $?; fi
  note "RESUME: still red, failing: $(echo $FAILING)"; exit 3
fi

[ ${#LANES[@]} -ge 1 ] && [ ${#LANES[@]} -le 4 ] || { say "a batch holds 1-4 lanes (got ${#LANES[@]})" >&2; exit 2; }
git -C "$REPO" rev-parse --verify -q "$BASE^{commit}" >/dev/null || { say "no base $BASE" >&2; exit 2; }
ORDER=("${LANES[@]}")
for lane in "${ORDER[@]}"; do
  git -C "$REPO" rev-parse --verify -q "$lane^{commit}" >/dev/null || { note "REFUSED: no such lane branch $lane"; exit 1; }
  bad=$(owned_touch "$lane")
  [ -z "$bad" ] || { note "REFUSED $lane before any merge: it touches integrator-owned files:"; echo "$bad" | sed 's/^/        /' | tee -a "$REPORT"; exit 1; }
done

while :; do
  build "${ORDER[@]}"; rc=$?
  [ $rc = 0 ] || exit $rc
  if [ ${#DROPPED[@]} -gt 0 ]; then
    REM=(); for l in "${ORDER[@]}"; do d=0; for x in "${DROPPED[@]}"; do [ "$x" = "$l" ] && d=1; done; [ $d = 1 ] || REM+=("$l"); done
    ORDER=("${REM[@]}")
  fi
  [ ${#ORDER[@]} -gt 0 ] || { note "NO LANE LEFT in the batch"; exit 5; }
  if t2; then land; exit $?; fi
  note "T2 RED over batch $N [$(IFS=' '; echo "${ORDER[*]}")]; failing: $(echo $FAILING)"
  [ -n "$FAILING" ] || { note "T2 failed with no test file named (log: $STATE/t2-$N.log); not guessing a culprit"; exit 3; }
  CULPRIT=''; BASE_RED=0
  if suspect_first; then HOW="suspect-first revert, $RUNS retest run(s)"
  elif bisect_chain; then HOW="first-parent bisect, $RUNS retest run(s)"
  elif [ "$BASE_RED" = 1 ]; then note "BASE RED: the failing files also fail on $BASE; recorded, not blamed on any lane"; exit 4
  else note "no culprit found"; exit 3; fi
  if [ "$CULPRIT" = INTEGRATOR ]; then
    note "CULPRIT: the integrator commit ($HOW). Fix it in $WT (amend), then: scripts/merge-train.sh --resume --n $N"; exit 3
  fi
  note "CULPRIT: $CULPRIT at ${CULPRIT_SHA:0:12} ($HOW); candidate $CAND; failing tests: $(echo $FAILING); log: $STATE/t2-$N.log"
  REM=(); for l in "${ORDER[@]}"; do [ "$l" = "$CULPRIT" ] || REM+=("$l"); done
  ORDER=("${REM[@]}"); RUNS=0
done
