#!/usr/bin/env bash
# The mutants of server/features/sessions/verify-ultrareview.test.ts: each one must make it fail. The files are restored
# after each run, whatever happens. Run from the repository root, through the memory gate (heavy).
#   1. shell-string: the CLI is spawned through `sh -c` with the target interpolated into one command line.
#   2. no-running-check: a second start while a review runs is not refused (two billed reviews).
#   3. no-turn-check: a start while a turn runs is not refused.
#   4. no-target-check: the service takes any target the route's schema did not see (a flag, a shell word).
#   5. no-restart-sweep: a review a restart cut off stays `running` for good.
#   6. no-watch: a running review is never stopped when its session's row goes.
set -u
cd "$(dirname "$0")/../../.."
TEST=server/features/sessions/verify-ultrareview.test.ts
LOGS=${TMPDIR:-/tmp}
run() { SERVER_TEST_POSTGRES=off pnpm exec vitest run --project server "$TEST" >"$LOGS/ultrareview-mutant-$1.log" 2>&1; }
caught=0
mutate() { # name, file, old, new
  local name=$1 file=$2
  cp "$file" "$file.orig"
  OLD="$3" NEW="$4" python3 - "$file" <<'PY'
import os, sys
p = sys.argv[1]; s = open(p).read(); old = os.environ['OLD']; new = os.environ['NEW']
assert s.count(old) == 1, f'mutant anchor not found once in {p}'
open(p, 'w').write(s.replace(old, new))
PY
  if run "$name"; then echo "MUTANT SURVIVED: $name (log $LOGS/ultrareview-mutant-$name.log)"; else echo "caught: $name"; caught=$((caught + 1)); fi
  mv "$file.orig" "$file"
}
if ! run baseline; then echo "the proof fails unmutated (log $LOGS/ultrareview-mutant-baseline.log)"; exit 1; fi
mutate shell-string server/features/sessions/ultrareview.ts \
  "(seam.spawn ?? defaultSpawn)(binary, args, { cwd: project.dir, env, stdio, windowsHide: true })" \
  "(seam.spawn ?? defaultSpawn)('/bin/sh', ['-c', [binary, ...args].join(' ')], { cwd: project.dir, env, stdio, windowsHide: true })"
mutate no-running-check server/features/sessions/ultrareview.ts \
  "  if (registry.has(session.id)) throw conflict('An Ultrareview is already running for this session.');" \
  ""
mutate no-turn-check server/features/sessions/ultrareview.ts \
  "  if (liveTurnsOf(services).running(session.id) !== null)" \
  "  if (liveTurnsOf(services).running(session.id) === 'never')"
mutate no-target-check server/features/sessions/ultrareview.ts \
  "  if (CODE_ULTRAREVIEW_PR_PATTERN.test(target) || CODE_ULTRAREVIEW_REF_PATTERN.test(target)) return target;" \
  "  return target;"
mutate no-restart-sweep server/features/sessions/module.ts \
  "      await failInterruptedUltrareviews(services).catch((error: unknown) => {" \
  "      await Promise.resolve(0).catch((error: unknown) => {"
mutate no-watch server/features/sessions/ultrareview.ts \
  "        if (found === undefined) entry.stop('The session was deleted, so its review was stopped.');" \
  "        if (found === null) entry.stop('The session was deleted, so its review was stopped.');"
echo "mutants caught: $caught/6"
[ "$caught" -eq 6 ]
