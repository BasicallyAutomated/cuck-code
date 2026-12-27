/**
 * verify-fleet-policy (ledger A3.15, A3.16, A3.17; DESIGN.md § Additions 7 and § Harness ideas 10-11): machine tags,
 * change rules and dry runs, idle-only machines, and placement by capability, each with its negative control or mutant,
 * run as the suites that hold them.
 *
 *   node scripts/verify/fleet-policy.ts [--e2e] [--server]    (through rq or `heavy --mem 8`; --server adds the server
 *                                                              suites (on SQLite);
 *                                                              --e2e adds the page in its four states)
 *
 * | Claim | Where | Negative control / mutant |
 * | --- | --- | --- |
 * | a kiosk is never a target, named or not, until untagged by hand | tests/unit/fleet/policy.test.ts | the untagged machine takes the same job |
 * | a production machine forces `ask`; a closed change window holds work until it opens | policy.test.ts | an untagged machine's ceiling is null |
 * | a dry run lists what would move and applies nothing | policy.test.ts | MUTANT: a dry run that applies the change changes the policy |
 * | an idle-only machine takes no job while its person is active, and one when they are away or outside hours | policy.test.ts | the flag off schedules regardless |
 * | unknown is never away (no report, stale report, only unknown signals) | policy.test.ts, packages/cli/src/worker/idle.test.ts | without loginctl every signal is null |
 * | a GPU task goes only to a machine that reports a GPU, an ARM task only to ARM; with no match it queues with the reason | policy.test.ts | MUTANT: a gate that ignores needs places a GPU task on a CPU machine |
 * | the worker reads logind and Windows's real output shapes | packages/cli/src/worker/idle.test.ts | a locked screen is away whatever the input says |
 * | the real Windows probe (user space; reads, plus one F24 key into its own session): Session 0 is unknown by design, the raw call grows with the clock, lock detection | packages/cli/src/worker/idle-windows.harness.ts (copy it and idle.ts into a folder, then `rq run --class windows --tier T1 --mem 2 --cwd <folder> -- node idle-windows.harness.ts`) | without the PowerShell every signal is unknown |
 * | the same probe as a vitest file | packages/cli/src/worker/idle.windows.test.ts | skipped off Windows |
 * | the policy endpoints, storage across a restart, a placement waiting with the reason | server/features/fleet/policy.test.ts (--server) | a bad tag is refused, a member is refused |
 * | the panel: four states, preview before apply | tests/unit/features/fleet/policy-panel*.test.tsx | a change after the preview turns Apply off |
 */
import { spawnSync } from 'node:child_process';
import { REPO_ROOT } from '../lib/paths.ts';

interface Run {
  readonly name: string;
  readonly args: readonly string[];
}

const RUNS: readonly Run[] = [
  {
    name: 'unit: tags, change rules, dry run, idle-only, capability placement, the scheduler',
    args: ['vitest', 'run', '--project', 'unit', 'tests/unit/fleet', '--maxWorkers', '4'],
  },
  {
    name: 'node: the worker’s idle and capability probes',
    args: ['vitest', 'run', '--project', 'node', 'packages/cli/src/worker/idle', '--maxWorkers', '4'],
  },
  {
    name: 'unit: the policy panel (four states, preview before apply) and the board it sits on',
    args: ['vitest', 'run', '--project', 'unit', 'tests/unit/features/fleet', '--maxWorkers', '4'],
  },
];

const SERVER: Run = {
  name: 'server: the policy endpoints, storage and placement through the fleet service',
  args: ['vitest', 'run', '--project', 'server', 'server/features/fleet', '--maxWorkers', '4'],
};

const E2E: Run = {
  name: 'e2e: the fleet page (with the policy section) in its four states, desktop and phone',
  args: ['playwright', 'test', 'tests/e2e/shell/fleet.spec.ts', '--project', 'chromium', '--project', 'pixel'],
};

const runs = [
  ...RUNS,
  ...(process.argv.includes('--server') ? [SERVER] : []),
  ...(process.argv.includes('--e2e') ? [E2E] : []),
];
let failed = 0;
for (const run of runs) {
  process.stdout.write(`\n━━ verify-fleet-policy: ${run.name}\n`);
  const result = spawnSync('pnpm', ['exec', ...run.args], { cwd: REPO_ROOT, stdio: 'inherit' });
  if (result.status !== 0) failed += 1;
}
process.stdout.write(`\nverify-fleet-policy: ${String(runs.length - failed)}/${String(runs.length)} suites green\n`);
process.exitCode = failed === 0 ? 0 : 1;
