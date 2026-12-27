#!/usr/bin/env bash
# L.23's whole-proof mutants: each one must make server/features/swarm/verify-swarm.test.ts fail. Mutants edit files,
# so this script runs only in a COPY of the repository, never in place: through rq on the CI VM (or the WSL rig), whose run
# folder (~/work/rq-<runid>) is a fresh copy. Anywhere else it refuses. The files are restored after each run anyway.
#   1. pairing-skipped: the serving instance pairs a peer without claiming its one-time code.
#   2. ceiling-ignored: the serving instance opens any session a peer asks for, whatever its ceiling for that peer.
#   3. remote-ceiling-not-made: a ceiling asked over the swarm is recorded as applied but never set on the box.
set -u
set -o pipefail
cd "$(dirname "$0")/../../.."
case "$PWD" in
  */rq-*) ;;
  *)
    echo "refused: mutants edit files; run this on a copy (rq run on the CI VM ...), never in a worktree" >&2
    exit 2
    ;;
esac
TEST=server/features/swarm/verify-swarm.test.ts
run() { SERVER_TEST_POSTGRES=off pnpm exec vitest run --project server "$TEST" >"/tmp/verify-swarm-mutant-$1.log" 2>&1; }
caught=0
mutate() { # name, file, then pairs of old/new
  local name=$1 file=$2
  shift 2
  cp "$file" "$file.orig"
  while [ "$#" -ge 2 ]; do
    if OLD="$1" NEW="$2" python3 - "$file" <<'PY'
import os, sys
p = sys.argv[1]; s = open(p).read(); old = os.environ['OLD']; new = os.environ['NEW']
assert s.count(old) == 1, f'mutant anchor not found once in {p}'
open(p, 'w').write(s.replace(old, new))
PY
    then :; else echo "ANCHOR MISSING: $name (the file is not what the mutant expects)"; mv "$file.orig" "$file"; exit 2; fi
    shift 2
  done
  if run "$name"; then echo "MUTANT SURVIVED: $name (log /tmp/verify-swarm-mutant-$name.log)"; else
    echo "caught: $name"
    grep -m3 -E '✗|×|FAIL|AssertionError' "/tmp/verify-swarm-mutant-$name.log" | sed 's/^/    /'
    caught=$((caught + 1))
  fi
  mv "$file.orig" "$file"
}
# The proof unmutated first: a mutant only counts as caught when the same proof passes without it.
if ! run baseline; then echo "BASELINE FAILED: the proof fails unmutated (log /tmp/verify-swarm-mutant-baseline.log)"; exit 2; fi
echo "baseline: passes unmutated"
mutate pairing-skipped server/features/swarm/peers.ts \
  "      if (claimed === undefined) return { ok: false, reason: 'bad_code' } as const;" \
  "      void claimed;"
mutate ceiling-ignored server/features/swarm/peers.ts \
  "  if (ceiling === 'none') return false;" \
  "  if (ceiling !== placement) return true;"
mutate remote-ceiling-not-made server/features/swarm/remote-changes.ts \
  "          ? await routes.setCeiling(change.machineId, change.ceiling)" \
  "          ? ({ ok: true } as const)"
echo "mutants caught: $caught/3"
[ "$caught" -eq 3 ]
