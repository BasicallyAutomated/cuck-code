/**
 * verify-evaluations (A4b.10): evaluations and learned routing. Each rule is a named check with a caught mutant, over the
 * real server and database with a scripted model (no vendor key), and the views' four states. The checks live in
 *   server/features/evaluations/verify-evaluations.test.ts   vitest `server` project: a planted worse model (fails 3 of
 *                                                            5 standard tasks) is held and the good one trusted; a held
 *                                                            model leaves the routing ladder until a manager accepts it
 *                                                            (mutant: still routed); a chain change re-runs the suite
 *                                                            (control: no change, no run; mutant: a change re-runs
 *                                                            nothing); learned rates equal the planted ledger rows and
 *                                                            outcomes per task kind, an unknown kind is a gap (mutants:
 *                                                            kinds pooled, an undo counted as success); the read tool's
 *                                                            gating; the next task of a kind starts at its learned entry
 *                                                            through the runtime's real ladder routing
 *   tests/unit/evaluations/                                   vitest `unit` project: learned.ts, get_routing_stats, and
 *                                                            the Evaluations and Learned routing views × loading, empty,
 *                                                            error, populated
 * This runner runs both in turn.
 *
 *   node scripts/verify/evaluations.ts
 *   node scripts/verify/evaluations.ts --only server   one of: server, unit
 *
 * Run it through the memory gate (heavy / rq); it starts vitest processes.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

const RUNS: readonly { readonly name: string; readonly args: readonly string[] }[] = [
  { name: 'server', args: ['--project', 'server', 'server/features/evaluations/verify-evaluations-local.test.ts'] },
  { name: 'unit', args: ['--project', 'unit', 'tests/unit/evaluations'] },
];

const onlyAt = process.argv.indexOf('--only');
const only = onlyAt >= 0 ? process.argv[onlyAt + 1] : undefined;
const chosen = only === undefined ? RUNS : RUNS.filter((run) => run.name === only);
if (chosen.length === 0) {
  process.stderr.write(`verify-evaluations: --only takes one of ${RUNS.map((run) => run.name).join(', ')}\n`);
  process.exit(2);
}

let status = 0;
for (const run of chosen) {
  const result = spawnSync('pnpm', ['exec', 'vitest', 'run', ...run.args, '--reporter=verbose'], {
    cwd: root,
    stdio: 'inherit',
    env: process.env,
  });
  if (result.status !== 0) status = result.status ?? 1;
}
process.exit(status);
