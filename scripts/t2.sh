#!/usr/bin/env bash
# t2 — the merge gate (docs/ci-shards.md § The merge gate): only the T3 shards (scripts/t3.sh) a merged change can
# reach, as `pnpm affected` maps it (scripts/affected.ts --shards, scripts/lib/affected/shards.ts). A merge runs
# this, never a full t3.sh: T3 is the wave gate, once per wave on the integration head.
#
# Usage: scripts/t2.sh --base <ref> [--rev <commit>] [--since <commit>] [--list] [--add a,b] [--no-cache]
#                      [--no-pregate]
#   --base        the integration head BEFORE the merge (or the batch): what the change is measured from (required)
#   --rev         the commit to gate (default HEAD)
#   --since       a commit t2 already gated in this batch (a fix round): the shards that were green there and that
#                 the change since it does not reach are carried forward; the rest run, narrowed to what `since..rev`
#                 reaches when they were green, in full (`base..rev`) when they were not. Never re-gate a fix round
#                 from the batch's base: that re-runs every shard of the batch for a one-file fix.
#   --list        print the selection and why, run nothing
#   --add         extra shards to run (names or families: `e2e-chromium-*`, `generators`)
#   --no-pregate  fan out at once (default: static-fast, about a minute, runs first and a red one stops the merge's
#                 gate before the long shards are submitted; 11 of 18 static reds of W3 were format, docs or brand)
#
# What runs: static-fast (the cheap check:static steps and the identifiers) and secrets always; `tsc -b`
# (static-types) and the ESLint parts the change reaches; the unit shard over the affected node + unit test files only;
# server, browser-chromium, backend, bundles, vitals, rebrand, rust and windows when their inputs changed; the e2e
# shards over the affected specs only (the gallery's three shards when the gallery spec is among them); the
# generators' shards when scripts/gen, the feature list or a @gen anchor changed; the capability flips of the groups
# whose tests changed (every switch when the switches did). Cross-browser, visual, macOS and the Windows JS shards are
# T3's only. The gated test shards decide with the flaky-test quarantine (scripts/flaky-gate.sh): a quarantined failure
# is listed under QUARANTINED FAIL and does not fail the merge; an expired entry does.
# State: $T3_ROOT/<commit>/ (default ~/t3): results/ (t3.sh's), t2-plan/ (the selection) and t2-green (the shards
# green at that commit, carried ones included: what a later --since reads).
set -uo pipefail

BASE='' REV=HEAD SINCE='' LIST=0 ADD='' NOCACHE=() PREGATE=1
while [ $# -gt 0 ]; do
  case "$1" in
    --base) BASE=$2; shift 2 ;;
    --rev) REV=$2; shift 2 ;;
    --since) SINCE=$2; shift 2 ;;
    --list) LIST=1; shift ;;
    --add) ADD=$2; shift 2 ;;
    --no-cache) NOCACHE=(--no-cache); shift ;;
    --no-pregate) PREGATE=0; shift ;;
    *) echo "t2: unknown option $1 (see the header of scripts/t2.sh)" >&2; exit 2 ;;
  esac
done
[ -n "$BASE" ] || { echo "usage: scripts/t2.sh --base <ref> [--rev <commit>] [--since <commit>] [--list]" >&2; exit 2; }
REPO=$(git rev-parse --show-toplevel) || exit 2
SHA=$(git -C "$REPO" rev-parse --verify "$REV^{commit}") || exit 2
git -C "$REPO" rev-parse --verify -q "$BASE^{commit}" >/dev/null || { echo "t2: no such base $BASE" >&2; exit 2; }
T3_ROOT=${T3_ROOT:-$HOME/t3}
RUN="$T3_ROOT/${SHA:0:12}"
PLAN="$RUN/t2-plan"
mkdir -p "$PLAN"
NODE=${T2_NODE:-node}

affected() { # affected <base> <dir>: the shard plan of base..SHA, as files in <dir>
  "$NODE" "$REPO/scripts/affected.ts" --base "$1" --rev "$SHA" --plan-dir "$2" >"$2.summary" 2>&1 ||
    { cat "$2.summary" >&2; echo "t2: affected failed for $1..${SHA:0:12}" >&2; exit 2; }
}
affected "$BASE" "$PLAN/full"
FULL="$PLAN/full"
SINCE_DIR='' SINCE_RUN='' SINCE_SHA=''
if [ -n "$SINCE" ]; then
  SINCE_SHA=$(git -C "$REPO" rev-parse --verify "$SINCE^{commit}") || exit 2
  git -C "$REPO" merge-base --is-ancestor "$SINCE_SHA" "$SHA" ||
    { echo "t2: --since $SINCE is not an ancestor of the gated commit" >&2; exit 2; }
  SINCE_RUN="$T3_ROOT/${SINCE_SHA:0:12}"
  affected "$SINCE_SHA" "$PLAN/since"
  SINCE_DIR="$PLAN/since"
fi

# green_at <run dir> <family>: the family was green there (its t2-green, or every result of its shards a pass).
green_at() {
  local dir=$1 fam=$2 f status any=0 name
  [ -n "$dir" ] || return 1
  if [ -f "$dir/t2-green" ] && grep -qxF "$fam" "$dir/t2-green"; then return 0; fi
  for f in "$dir"/results/*.result; do
    [ -e "$f" ] || continue
    name=$(basename "$f" .result)
    # shellcheck disable=SC2053 # a family is a glob on purpose; `unit` is also its slices once the plan splits it
    [[ $name == $fam || ($fam == unit && $name == unit-[0-9]*) ]] || continue
    read -r status _ <"$f"
    case $status in pass | pass-q | cached) any=1 ;; *) return 1 ;; esac
  done
  [ $any -eq 1 ]
}

# The plan: each family of the full selection runs (with the full parameters, or since's), or is carried forward.
RUNS=() CARRIED=() CAP=''
: >"$PLAN/unit-files"
: >"$PLAN/e2e-specs"
param() { # param <family> <plan dir>: that plan's parameters for the family
  case $1 in
    unit) cp "$2/unit-files" "$PLAN/unit-files" ;;
    e2e-chromium-* | e2e-gallery-*) sort -u "$2/e2e-specs" "$PLAN/e2e-specs" -o "$PLAN/e2e-specs" ;;
    capabilities-*) CAP=$(paste -sd, "$2/cap-groups") ;;
  esac
}
mapfile -t FAMILIES <"$FULL/shards"
for fam in "${FAMILIES[@]}"; do
  [ -n "$fam" ] || continue
  if [ -n "$SINCE_DIR" ] && green_at "$SINCE_RUN" "$fam"; then
    if grep -qxF "$fam" "$SINCE_DIR/shards"; then
      RUNS+=("$fam")
      param "$fam" "$SINCE_DIR"
    else
      CARRIED+=("$fam")
    fi
  else
    RUNS+=("$fam")
    param "$fam" "$FULL"
  fi
done
grep -qx ALL "$PLAN/e2e-specs" && echo ALL >"$PLAN/e2e-specs"
# Both e2e families read one spec list: the gallery's shards exist only when the gallery spec is in it.
if printf '%s\n' "${RUNS[@]}" | grep -qx 'e2e-gallery-\*' &&
  ! grep -qxE 'ALL|tests/e2e/gallery/gallery\.spec\.ts' "$PLAN/e2e-specs"; then
  echo 'tests/e2e/gallery/gallery.spec.ts' >>"$PLAN/e2e-specs"
fi
IFS=',' read -r -a extra <<<"$ADD"
for s in "${extra[@]}"; do [ -n "$s" ] && RUNS+=("$s"); done

since_note=''
[ -n "$SINCE_SHA" ] &&
  since_note="; since ${SINCE_SHA:0:12}: $(git -C "$REPO" diff --name-only "$SINCE_SHA" "$SHA" | grep -c .) files"
echo "t2: base $(git -C "$REPO" rev-parse --short "$BASE") rev ${SHA:0:12}, $(git -C "$REPO" diff --name-only "$BASE" "$SHA" | grep -c .) files changed$since_note"
while IFS=$'\t' read -r name why; do
  [ -n "$name" ] || continue
  tag=run
  printf '%s\n' "${CARRIED[@]}" | grep -qxF "$name" && tag=carried
  printf '  %-8s %-20s %s\n' "$tag" "$name" "$(echo "$why" | cut -c1-110)"
done <"$FULL/why"
for s in "${extra[@]}"; do [ -n "$s" ] && printf '  %-8s %-20s %s\n' run "$s" '--add'; done
count() { if grep -qx ALL "$1"; then echo all; else grep -c . "$1"; fi; }
echo "  unit files: $(count "$PLAN/unit-files"); e2e specs: $(count "$PLAN/e2e-specs"); capability groups: ${CAP:-none}"
while IFS=$'\t' read -r name command; do
  [ -n "$name" ] && echo "  also owed, not a t3 shard: $name ($command)"
done <"$FULL/outside-t3"
[ $LIST -eq 1 ] && exit 0

export T3_ROOT T3_TIER=${T3_TIER:-T2} T3_NAME=${T3_NAME:-t2:}
T3=(bash "$REPO/scripts/t3.sh" --rev "$SHA" "${NOCACHE[@]}")
if [ $PREGATE -eq 1 ] && printf '%s\n' "${RUNS[@]}" | grep -qx 'static-fast'; then
  echo "t2: pre-gate: static-fast first"
  "${T3[@]}" --only static-fast || { echo "t2: static-fast is red; the other shards were not submitted"; exit 1; }
  mapfile -t RUNS < <(printf '%s\n' "${RUNS[@]}" | grep -vx 'static-fast')
fi
rc=0
if [ ${#RUNS[@]} -gt 0 ]; then
  args=(--only "$(printf '%s\n' "${RUNS[@]}" | paste -sd, -)")
  [ -s "$PLAN/unit-files" ] && args+=(--unit-files "$PLAN/unit-files")
  [ -s "$PLAN/e2e-specs" ] && args+=(--e2e-specs "$PLAN/e2e-specs")
  [ -n "$CAP" ] && [ "$CAP" != ALL ] && args+=(--cap-groups "$CAP")
  "${T3[@]}" "${args[@]}"
  rc=$?
fi

# What is green at this commit now, for the next fix round's --since.
{
  printf '%s\n' "${CARRIED[@]}"
  for fam in "${FAMILIES[@]}"; do green_at "$RUN" "$fam" && echo "$fam"; done
} | grep . | sort -u >"$RUN/t2-green"
[ ${#CARRIED[@]} -gt 0 ] && echo "t2: carried forward from ${SINCE_SHA:0:12}: ${CARRIED[*]}"
exit $rc
