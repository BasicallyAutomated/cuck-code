#!/usr/bin/env bash
# flaky-gate — run one test shard's command and decide its result with the flaky-test quarantine
# (docs/ci-shards.md § Flaky tests; scripts/flaky-quarantine.json; scripts/lib/flaky.ts).
#
# Usage: scripts/flaky-gate.sh <shard> <vitest|playwright> <projects|-> -- <command…>
#   <projects>  the Vitest projects the command runs, comma-separated (`node,unit`, `server`, `browser (chromium)`);
#               `-` for Playwright, whose report names each test's project.
#
# The command runs once, as it would without the gate, with TEST_JSON_REPORT naming a file under
# test-results/flaky/<shard>/ (vitest.config.ts and playwright.config.ts add the runner's json reporter for it) and
# its output kept beside it. Then `node scripts/flaky-quarantine.ts verdict` reads the report: a failure an unexpired
# quarantine entry names is printed under QUARANTINED FAIL and does not fail the shard; any other failure, an expired
# entry the run reached, or anything the report cannot pin on a test (no report, a signal, unhandled errors) fails it.
# Nothing is re-run. Run it from the checkout's root.
set -uo pipefail

[ $# -ge 4 ] && [ "$4" = -- ] || { echo "usage: scripts/flaky-gate.sh <shard> <vitest|playwright> <projects|-> -- <command…>" >&2; exit 2; }
shard=$1 runner=$2 projects=$3
shift 4
[[ "$shard" =~ ^[a-z0-9][a-z0-9-]*$ ]] || { echo "flaky-gate: bad shard name '$shard'" >&2; exit 2; }
[ "$projects" = - ] && projects=''

dir="test-results/flaky/$shard"
rm -rf "$dir" && mkdir -p "$dir" || exit 2
export TEST_JSON_REPORT="$PWD/$dir/report.json"
"$@" 2>&1 | tee "$dir/output.log"
rc=${PIPESTATUS[0]}
echo "flaky-gate: $shard: the runner exited $rc; deciding with the quarantine"
exec node scripts/flaky-quarantine.ts verdict --shard "$shard" --runner "$runner" --projects "$projects" \
  --exit "$rc" --report "$TEST_JSON_REPORT" --log "$dir/output.log"
