/**
 * verify-check-budget (A2b.16): the check budget's proof over the real server and its SQLite database, and its page's four
 * states. The checks live in
 *   server/features/check-budget/check-budget-local.test.ts    vitest `server` project, on SQLite (L.6): the budget per
 *                                                              app or project through the real routes (the archived
 *                                                              server half with its mutants: archive/server-mode)
 *   tests/unit/check-budget/                                   vitest `unit` project: the pure planner and the view's
 *                                                              four states
 *
 *   node scripts/verify/check-budget.ts
 *   node scripts/verify/check-budget.ts --only server   one of: server, unit, session
 *
 * Run it through the memory gate (heavy / rq); it starts vitest processes.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

const RUNS: readonly { readonly name: string; readonly args: readonly string[] }[] = [
  { name: 'server', args: ['--project', 'server', 'server/features/check-budget/check-budget-local.test.ts'] },
  { name: 'unit', args: ['--project', 'unit', 'tests/unit/check-budget'] },
  // Live sessions on the budget (and co-editing's session wiring, A4g.9), in the local app with its mutants.
  { name: 'session', args: ['--project', 'server', 'server/features/sessions/verify-session-checks.test.ts'] },
];

const onlyAt = process.argv.indexOf('--only');
const only = onlyAt >= 0 ? process.argv[onlyAt + 1] : undefined;
const chosen = only === undefined ? RUNS : RUNS.filter((run) => run.name === only);
if (chosen.length === 0) {
  process.stderr.write(`verify-check-budget: --only takes one of ${RUNS.map((run) => run.name).join(', ')}\n`);
  process.exit(2);
}

let status = 0;
for (const run of chosen) {
  const result = spawnSync('pnpm', ['exec', 'vitest', 'run', ...run.args, '--reporter=verbose'], {
    cwd: root,
    stdio: 'inherit',
  });
  if (result.status !== 0) status = result.status ?? 1;
}
process.exit(status);
