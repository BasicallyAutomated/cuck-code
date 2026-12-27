/**
 * verify-lanes (DESIGN § Verification; ledger A2.21, A2.23, with A2.20 and A2.22's claims): against real
 * git, real worktrees, the real hub admission queue and real `node --test` runs, in a temp folder.
 *
 *   node scripts/verify/lanes.ts           (through `heavy --mem 4`; needs git and Node on PATH; no database)
 *
 * | Check | Claim | Mutant (must make it fail) |
 * | --- | --- | --- |
 * | isolation | two lanes edit and commit at the same time without touching each other's tree or index | one shared tree for every lane |
 * | staleResult | `run_tests` answers at once; the result names the commit it ran on, arrives at the next step boundary, an unchanged tree is never tested twice, and it is stale once the lane moves past it | results never stale; no test cache |
 * | redGate | the merge queue never moves main past a red gate; on green it moves and the other lanes hear it | the base moves on any verdict |
 * | claimFlag | an edit into another lane's claimed path is flagged to both agents (an overlap shown at open) | only the claiming lane is told |
 * | peersInform | a peer message cannot answer a permission prompt or raise a mode; it arrives untrusted | agents act for other sessions |
 * | chatter | two agents bouncing messages trip the chatter guard; the supervisor hears it once | no chatter guard |
 * | roomClaimWait, roomPersonReach, roomReleaseFrees, roomPeerApprove, roomChatter | the coordination room (A2.41): ./lib/lanes-room.ts has the table | one mutant each |
 */
import { CHECKS, CheckFailed } from './lib/lanes-checks.ts';
import { INTEGRATOR_CHECKS } from './lib/lanes-integrator-checks.ts';
import { INTEGRATOR_MUTANTS } from './lib/lanes-integrator-mutants.ts';
import { MUTANTS } from './lib/lanes-mutants.ts';
import { ROOM_CHECKS, ROOM_MUTANTS } from './lib/lanes-room.ts';
import { TASK_CHECKS, TASK_MUTANTS } from './lib/lanes-task-checks.ts';

/** Every check against the real code, and every mutant as the check it must fail. */
const checks: Readonly<Record<string, () => Promise<void>>> = {
  ...Object.fromEntries(Object.entries(CHECKS).map(([name, check]) => [name, () => check()])),
  ...Object.fromEntries(Object.entries(INTEGRATOR_CHECKS).map(([name, check]) => [name, () => check()])),
  ...TASK_CHECKS,
  ...Object.fromEntries(Object.entries(ROOM_CHECKS).map(([name, check]) => [name, () => check()])),
};
const mutants: readonly { readonly name: string; readonly check: string; readonly run: () => Promise<void> }[] = [
  ...MUTANTS.map((m) => ({ name: m.name, check: m.check, run: () => CHECKS[m.check](m.impl) })),
  ...INTEGRATOR_MUTANTS.map((m) => ({ name: m.name, check: m.check, run: () => INTEGRATOR_CHECKS[m.check](m.impl) })),
  ...TASK_MUTANTS,
  ...ROOM_MUTANTS.map((m) => ({ name: m.name, check: m.check, run: () => ROOM_CHECKS[m.check](m.impl) })),
];
const only = process.argv[2];

let failed = 0;
const line = (text: string): void => {
  process.stdout.write(`${text}\n`);
};

for (const [name, check] of Object.entries(checks)) {
  if (only !== undefined && !name.startsWith(only)) continue;
  const started = Date.now();
  try {
    await check();
    line(`PASS  ${name} (${String(Date.now() - started)} ms)`);
  } catch (error) {
    failed += 1;
    line(`FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
    if (!(error instanceof CheckFailed) && error instanceof Error && error.stack) line(error.stack);
  }
}

let ran = 0;
for (const mutant of mutants) {
  if (only !== undefined && !mutant.check.startsWith(only)) continue;
  ran += 1;
  try {
    await mutant.run();
    failed += 1;
    line(`FAIL  mutant "${mutant.name}" survived ${mutant.check}`);
  } catch (error) {
    if (error instanceof CheckFailed) line(`PASS  mutant "${mutant.name}" caught by ${mutant.check}: ${error.message}`);
    else {
      failed += 1;
      line(
        `FAIL  mutant "${mutant.name}" crashed ${mutant.check} instead of failing it: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

const checked = Object.keys(checks).filter((name) => only === undefined || name.startsWith(only)).length;
const total = checked + ran;
line(`\nverify-lanes: ${String(total - failed)}/${String(total)} (${String(checked)} checks, ${String(ran)} mutants)`);
process.exitCode = failed === 0 ? 0 : 1;
