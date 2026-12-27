#!/usr/bin/env bash
# Hub-linked workers' mutants: each one must make server/features/machines/verify-hub-workers.test.ts fail. The files
# are restored after each run, whatever happens. Run from anywhere, through the memory gate (heavy).
#   1. higher-ceiling: a worker paired through the hub is accepted at Full instead of Sandbox.
#   2. reusable-code: a hub-minted code is not spent when a worker pairs with it.
#   3. stop-not-checked: a hub's stop of its own workers is not checked when a lease opens.
#   4. deny-list-skipped: a server-kept input source is stored without the deny-list.
#   5. old-socket-open: a re-pair leaves what the old key held (its leases, its link) running.
#   6. other-device-accepted: a hub code pairs a device reporting another fingerprint into the agent's machine.
#   7. unknown-sandboxes-true: an offer that does not say whether the agent places sandboxes reads as placing them.
#   8. starts-at-sandbox: a new machine that places no sandboxes starts at Sandbox whatever the hub allows.
#   9. pairing-lowers: a hub pairing puts an existing machine back at Sandbox (a person's Full lost).
#  10. person-level-moved: the hub raises a level a person set.
#  11. twin-before-worker-row: an offer merges into a twin by fingerprint before the built-in worker's own row.
#  12. hub-never-lowers: a level the hub chose stays when the worker says it places sandboxes.
#  13. no-person-restore: a person's Full an old pairing lowered is left at Sandbox.
#  14. connect-not-settled: a built-in worker's report at connect never moves its level.
#  15. default-ignores-sandboxes: a tool call with no level asked runs Direct on a machine that places sandboxes
#      (checked by commands-refusal.test.ts).
#  16. card-hides-direct: run_on_machine's card does not say a call runs directly (tests/unit list-machines.test.ts).
set -u
cd "$(dirname "$0")/../../.."
TEST=server/features/machines/verify-hub-workers.test.ts
LOGS="${TMPDIR:-/tmp}"
run() { # name, [project, test]
  SERVER_TEST_POSTGRES=off pnpm exec vitest run --project "${2:-server}" "${3:-$TEST}" >"$LOGS/hub-workers-mutant-$1.log" 2>&1
}
caught=0
mutate() { # name, file, old, new, [project, test]
  local name=$1 file=$2 old=$3 new=$4 project=${5:-server} test=${6:-$TEST}
  cp "$file" "$file.orig"
  OLD="$old" NEW="$new" python3 - "$file" <<'PY'
import os, sys
p = sys.argv[1]; s = open(p).read(); old = os.environ['OLD']; new = os.environ['NEW']
assert s.count(old) == 1, f'mutant anchor not found once in {p}'
open(p, 'w').write(s.replace(old, new))
PY
  if run "$name" "$project" "$test"; then echo "MUTANT SURVIVED: $name (log $LOGS/hub-workers-mutant-$name.log)"; else echo "caught: $name"; caught=$((caught + 1)); fi
  mv "$file.orig" "$file"
}
mutate higher-ceiling server/features/machines/hub-levels.ts \
  "export const HUB_FIRST_CEILING: EffectiveLevel = 'sandbox';" \
  "export const HUB_FIRST_CEILING: EffectiveLevel = 'full';"
mutate reusable-code server/features/machines/pairing.ts \
  "      .set({ used_at: now, machine_id: machineId })" \
  "      .set({ used_at: agentId === null ? now : null, machine_id: machineId })"
mutate stop-not-checked server/features/machines/service.ts \
  "    await this.#refuseWhileStopped(request.machineId);
    const own = this.#links.get(request.machineId);" \
  "    const own = this.#links.get(request.machineId);"
mutate deny-list-skipped server/features/machines/input-sources.ts \
  "      const refusal = sourceRefusal(source, declared, platformOf(machine.os));" \
  "      const refusal = Object.keys(source.paths).every((key) => declared.includes(key)) ? null : 'undeclared';"
mutate old-socket-open server/features/machines/module.ts \
  "        if (result.ok && result.rekeyed === true) await machines.rekeyed(result.machine.id);" \
  ""
mutate other-device-accepted server/features/machines/pairing.ts \
  "  if (existing !== null && existing.fingerprint !== '' && existing.fingerprint !== answer.report.fingerprint) {" \
  "  if (existing !== null && existing.fingerprint === 'never') {"
mutate unknown-sandboxes-true server/features/machines/hub-agents.ts \
  "        sandboxes: agent.sandboxes ?? false," \
  "        sandboxes: agent.sandboxes ?? true,"
mutate starts-at-sandbox server/features/machines/hub-levels.ts \
  "  return hubMax;
}" \
  "  return HUB_FIRST_CEILING;
}"
mutate pairing-lowers server/features/machines/pairing.ts \
  "      .set({ ...columns, ...(settled === undefined ? {} : { ceiling: settled }) })" \
  "      .set({ ...columns, ceiling: settled ?? 'sandbox' })"
mutate person-level-moved server/features/machines/hub-levels.ts \
  "  if (person !== null) return person.to !== null && rank(person.to) > rank(machine.ceiling) ? person.to : undefined;" \
  ""
mutate twin-before-worker-row server/features/machines/hub-agents.ts \
  "  preferWorkerRow: () => true," \
  "  preferWorkerRow: () => false,"
mutate hub-never-lowers server/features/machines/hub-levels.ts \
  "  return hub !== null && hub.to === machine.ceiling ? start : undefined;" \
  "  return hub === null ? undefined : undefined;"
mutate no-person-restore server/features/machines/hub-levels.ts \
  "  if (person !== null) return person.to !== null && rank(person.to) > rank(machine.ceiling) ? person.to : undefined;" \
  "  if (person !== null) return undefined;"
mutate connect-not-settled server/features/machines/pairing.ts \
  "  if (machine.pairedVia === 'hub' && machine.autohubDeviceId !== null) {" \
  "  if (machine.pairedVia === 'hub' && machine.autohubDeviceId === 'never') {"
mutate default-ignores-sandboxes server/features/machines/commands.ts \
  "    if ((await this.#machines.machine(machineId)).sandboxes) return 'sandbox';" \
  "" server server/features/machines/commands-refusal.test.ts
mutate card-hides-direct packages/agent-runtime/src/tools/machines/index.ts \
  "        ? ', directly (no sandbox)'" \
  "        ? ''" unit tests/unit/machines/list-machines.test.ts
echo "mutants caught: $caught/16"
[ "$caught" -eq 16 ]
