/**
 * verify-governance (ledger A4b.6, A4b.8, A4b.11, A4b.12; DESIGN § Further ideas › Filling gaps 3 and 7, § AI spend
 * per feature and person, § Choosing the model for each job): compute quotas, safety scans, cost per feature with
 * machine time and the tier report, each claim with its negative control or mutant, run as the suites that hold it.
 *
 *   node scripts/verify/governance.ts [--only server|unit]   (through rq or `heavy --mem 8`; the server
 *                                                                      suites run on SQLite)
 *
 * | Claim | Where | Negative control / mutant |
 * | --- | --- | --- |
 * | under its quota a sandbox starts through the real SandboxService; past a refuse quota it is refused with the reason, unseen by the fleet | server/features/quotas/verify-quotas.test.ts 1+2 | the start under quota runs |
 * | past a queue quota a start waits, listed with its reason, and starts when a slot frees | verify-quotas.test.ts 3 | — (the wait is observed, then the start) |
 * | past the month's machine-minutes a start is refused at once | verify-quotas.test.ts 4 | no minutes check: the same start runs |
 * | admission races never exceed the quota (12 starts, quota 3) | verify-quotas.test.ts 5+6 | no per-scope lock exceeds it; no concurrency check admits all 12 |
 * | the fleet observer makes the fleet's jobs durable history and ends a lease whose job is gone | verify-quotas.test.ts 8 | — |
 * | a clean tree passes; a planted secret, vulnerable dependency (npm and pnpm lockfiles, offline database) and GPL licence are reported and block per the policy | server/features/safety-scans/verify-safety-scans.test.ts 1–4 | the clean tree; the fixed version; advisory pass, licence pass and enforcement each removed |
 * | a commit adding a vulnerable lockfile is refused with the index restored; an import with one refuses that project | verify-safety-scans.test.ts 5+6 | the clean commit and the clean import go through |
 * | cost per feature equals the sum of its sessions and the planted rows; machine time beside the dollars; unpriced never $0 | server/features/cost-reports/verify-cost-reports.test.ts 1–3 | task read from rows only; feature summed from its task's rows only |
 * | the tier report per organisation and month; a row with no tier is named, never counted as zero | verify-cost-reports.test.ts 6 | untiered rows folded into `fast` |
 * | the four panels in their four states | tests/unit/features/admin/governance.test.tsx | — |
 * | Admin › Governance at desktop and phone width (axe) | tests/e2e/shell/admin.governance.spec.ts (--e2e) | — |
 */
import { spawnSync } from 'node:child_process';
import { REPO_ROOT } from '../lib/paths.ts';

interface Run {
  readonly name: string;
  readonly group: 'server' | 'unit' | 'e2e';
  readonly args: readonly string[];
}

const RUNS: readonly Run[] = [
  {
    name: 'server: safety scans, cost and tier reports (with their mutants)',
    group: 'server',
    args: [
      'vitest',
      'run',
      '--project',
      'server',
      'server/features/safety-scans',
      'server/features/cost-reports',
      'server/features/imports',
      'server/features/sandboxes',
      '--maxWorkers',
      '4',
    ],
  },
  {
    name: 'unit: the git service with its safety option',
    group: 'unit',
    args: ['vitest', 'run', '--project', 'unit', 'tests/unit/git', '--maxWorkers', '4'],
  },
];

const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : undefined;
const runs = RUNS.filter(
  (run) => (run.group !== 'e2e' || process.argv.includes('--e2e')) && (only === undefined || run.group === only),
);
let failed = 0;
for (const run of runs) {
  process.stdout.write(`\n━━ verify-governance: ${run.name}\n`);
  const result = spawnSync('pnpm', ['exec', ...run.args], { cwd: REPO_ROOT, stdio: 'inherit' });
  if (result.status !== 0) failed += 1;
}
process.stdout.write(`\nverify-governance: ${String(runs.length - failed)}/${String(runs.length)} suites green\n`);
process.exitCode = failed === 0 ? 0 : 1;
