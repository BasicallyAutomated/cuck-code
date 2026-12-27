#!/usr/bin/env bash
# merge-train.test.sh — proof for AR.6 (W2 plan § 6.7), in a scratch clone: fake lanes, a fake gate, real git.
# Each case is a negative control for the rule it exercises (the control case shows the same batch landing when nothing
# is planted). Run it through the memory gate: heavy --mem 2 --name ar6:train -- bash scripts/merge-train.test.sh
set -uo pipefail
SRC=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
PASS=0 FAILN=0
ok() { PASS=$((PASS + 1)); echo "ok    $*"; }
no() { FAILN=$((FAILN + 1)); echo "FAIL  $*"; }
# check <description> <cmd...> [&& <cmd...>]...: every segment must pass; a segment led by ! must fail.
check() {
  local d=$1; shift; local seg=() good=1 neg
  run() { neg=0; [ "${seg[0]:-}" = '!' ] && { neg=1; seg=("${seg[@]:1}"); }
    if "${seg[@]}"; then [ $neg = 0 ] || good=0; else [ $neg = 1 ] || good=0; fi; seg=(); }
  local a; for a in "$@"; do if [ "$a" = '&&' ]; then run; else seg+=("$a"); fi; done; run
  if [ $good = 1 ]; then ok "$d"; else no "$d"; fi
}

# A scratch repo: base branch integ-w2 with a shared lib, a core test over it, and a fake gate that runs tests/*.test.sh.
mkrepo() { # dir
  local d=$1; rm -rf "$d"; git init -q -b integ-w2 "$d"; cd "$d" || exit 1
  git config user.email t@example.invalid; git config user.name train-test
  mkdir -p scripts tests lib
  cp "$SRC/scripts/merge-train.sh" scripts/
  echo 'VALUE=1' > lib/lib.sh
  printf '%s\n' '. lib/lib.sh' '[ "$VALUE" = 1 ]' > tests/core.test.sh
  cat > scripts/fake-t2.sh <<'T'
#!/usr/bin/env bash
rc=0; for f in tests/*.test.sh; do bash "$f" >/dev/null 2>&1 || { echo "FAIL  $f"; rc=1; }; done; exit $rc
T
  cat > scripts/fake-retest.sh <<'T'
#!/usr/bin/env bash
echo x >> "$RUNLOG"; rc=0; for f in "$@"; do bash "$f" >/dev/null 2>&1 || rc=1; done; exit $rc
T
  git add -A; git commit -q -m base
}
lane() { # name file content [more files via env]
  git checkout -q -b "cc/$1" integ-w2; mkdir -p "$(dirname "$2")"; printf '%s\n' "$3" > "$2"
  git add -A; git commit -q -m "feat: $1"; git checkout -q integ-w2
}
train() { # args to merge-train
  RUNLOG="$PWD/.runlog" T2_CMD='bash scripts/fake-t2.sh' RETEST_CMD='bash scripts/fake-retest.sh "$@"' \
    bash scripts/merge-train.sh --base integ-w2 --base-worktree "$PWD" "$@"
}
export RUNLOG
retests() { [ -f .runlog ] && wc -l < .runlog || echo 0; }

echo "== case 0 (control): three clean lanes land together"
mkrepo "$TMP/r0"; cd "$TMP/r0" || exit 1
lane a tests/a.test.sh 'true'; lane b tests/b.test.sh 'true'; lane c tests/c.test.sh 'true'
B0=$(git rev-parse integ-w2); train --n 0 cc/a cc/b cc/c >out 2>&1; rc=$?
check "control: exit 0" [ $rc = 0 ]
check "control: all three tests on integ-w2" [ -e tests/a.test.sh ] && [ -e tests/b.test.sh ] && [ -e tests/c.test.sh ]
check "control: one merge commit per lane on the first-parent chain" [ "$(git rev-list --first-parent --count "$B0..integ-w2")" = 3 ]
check "control: no retest was needed" [ "$(retests)" = 0 ]

echo "== case 1: a lane carries a failing unit test -> suspect-first names it in one run; the batch of two lands"
mkrepo "$TMP/r1"; cd "$TMP/r1" || exit 1
lane a tests/a.test.sh 'true'; lane b tests/b.test.sh 'false'; lane c tests/c.test.sh 'true'
B1=$(git rev-parse integ-w2); train --n 1 cc/a cc/b cc/c >out 2>&1; rc=$?
check "1: exit 0 (rebuilt batch landed)" [ $rc = 0 ]
check "1: culprit named is cc/b" grep -q 'CULPRIT: cc/b ' out
check "1: found by suspect-first in exactly one retest run" [ "$(retests)" = 1 ] && grep -q 'suspect-first revert, 1 retest' out
check "1: the report names the failing test" grep -q 'tests/b.test.sh' out
check "1: integ-w2 holds a and c, not b" [ -e tests/a.test.sh ] && [ -e tests/c.test.sh ] && [ ! -e tests/b.test.sh ]
check "1: two merge commits landed" [ "$(git rev-list --first-parent --count "$B1..integ-w2")" = 2 ]
check "1: the candidate branch is gone" [ -z "$(git branch --list 'cand/*')" ]

echo "== case 2: failure planted in the integrator commit -> no lane bounced; fix in place; --resume lands"
mkrepo "$TMP/r2"; cd "$TMP/r2" || exit 1
lane a tests/a.test.sh 'true'; lane c tests/c.test.sh 'true'
B2=$(git rev-parse integ-w2)
INTEG_CMD='printf "false\n" > tests/gen.test.sh' train --n 2 cc/a cc/c >out 2>&1; rc=$?
check "2: exit 3 (integrator is the culprit)" [ $rc = 3 ]
check "2: report blames the integrator commit, no lane" grep -q 'CULPRIT: the integrator commit' out && ! grep -q 'CULPRIT: cc/' out
check "2: integ-w2 did not move" [ "$(git rev-parse integ-w2)" = "$B2" ]
W=$(git rev-parse --git-common-dir)/merge-train/cand-2
( cd "$W" && printf 'true\n' > tests/gen.test.sh && git add -A && git commit -q --amend --no-edit )
RUNLOG="$PWD/.runlog" T2_CMD='bash scripts/fake-t2.sh' bash scripts/merge-train.sh --base integ-w2 --base-worktree "$PWD" --resume --n 2 >out2 2>&1; rc=$?
check "2: --resume lands the same batch" [ $rc = 0 ] && [ -e tests/a.test.sh ] && [ -e tests/c.test.sh ] && [ -e tests/gen.test.sh ]
check "2: both lanes still in (none dropped)" [ "$(git rev-list --first-parent --count "$B2..integ-w2")" = 3 ]

echo "== case 3: a lane commit touching schema.prisma -> refused before any merge"
mkrepo "$TMP/r3"; cd "$TMP/r3" || exit 1
lane a tests/a.test.sh 'true'; lane c prisma/schema.prisma 'model X {}'
B3=$(git rev-parse integ-w2); train --n 3 cc/a cc/c >out 2>&1; rc=$?
check "3: exit 1 (refused)" [ $rc = 1 ]
check "3: names the lane and the file" grep -q 'REFUSED cc/c' out && grep -q 'prisma/schema.prisma' out
check "3: no candidate branch or worktree was created" [ -z "$(git branch --list 'cand/*')" ] && [ ! -d "$(git rev-parse --git-common-dir)/merge-train/cand-3" ]
check "3: integ-w2 did not move, lane a not landed" [ "$(git rev-parse integ-w2)" = "$B3" ]

echo "== case 4: the failing file belongs to no lane (a lane broke a shared lib) -> first-parent bisect"
mkrepo "$TMP/r4"; cd "$TMP/r4" || exit 1
lane a tests/a.test.sh 'true'; lane b lib/lib.sh 'VALUE=2'; lane c tests/c.test.sh 'true'
B4=$(git rev-parse integ-w2); train --n 4 cc/a cc/b cc/c >out 2>&1; rc=$?
check "4: exit 0, culprit cc/b found by bisect" [ $rc = 0 ] && grep -q 'CULPRIT: cc/b ' out && grep -q 'first-parent bisect' out
check "4: a and c landed, lib unchanged" [ -e tests/a.test.sh ] && [ -e tests/c.test.sh ] && [ "$(cat lib/lib.sh)" = 'VALUE=1' ]
check "4: report names tests/core.test.sh" grep -q 'tests/core.test.sh' out

echo "== case 5: the base itself is red -> nobody is blamed"
mkrepo "$TMP/r5"; cd "$TMP/r5" || exit 1
printf 'false\n' > tests/core.test.sh; git add -A; git commit -q -m 'red base'
lane a tests/a.test.sh 'true'; lane c tests/c.test.sh 'true'
B5=$(git rev-parse integ-w2); train --n 5 cc/a cc/c >out 2>&1; rc=$?
check "5: exit 4, BASE RED, base unmoved" [ $rc = 4 ] && grep -q 'BASE RED' out && [ "$(git rev-parse integ-w2)" = "$B5" ]

echo "== $PASS passed, $FAILN failed"
[ "$FAILN" = 0 ]
