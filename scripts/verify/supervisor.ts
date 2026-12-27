/**
 * verify-supervisor (A2b.8 the supervisor, A2b.13 the spend tripwire): each rule is a named check with a caught
 * mutant, over the real server and database, and the chip's four states. The checks live in
 *   server/features/supervisor/verify-supervisor.test.ts     vitest `server` project: a stalled, a looping, an
 *                                                            unanswered-prompt and a budget-burning session each
 *                                                            detected and escalated in order, a stuck queued run, the
 *                                                            scripted cheap judgment, the healthy negative control
 *   server/features/spend-tripwire/verify-tripwire.test.ts   vitest `server` project: a jump pauses every agent and
 *                                                            tells the admins, steady spend never trips, resume
 *   tests/browser/supervisor/supervisor-chip.test.tsx        vitest `browser` project: the chip × loading, empty,
 *                                                            error, populated, tripped × desktop and phone
 * This runner points the server checks at a database and runs the three in turn.
 *
 *   node scripts/verify/supervisor.ts
 *   node scripts/verify/supervisor.ts --only tripwire  one of: supervisor, tripwire, chip
 *
 * Run it through the memory gate (heavy / rq); it starts vitest processes.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

const RUNS: readonly { readonly name: string; readonly args: readonly string[] }[] = [
  {
    name: 'supervisor',
    args: ['--project', 'server', 'server/features/supervisor/verify-supervisor.test.ts'],
  },
  {
    name: 'tripwire',
    args: ['--project', 'server', 'server/features/spend-tripwire/tripwire-local.test.ts'],
  },
  {
    name: 'chip',
    args: ['--project', 'browser', '--browser.name=chromium', 'tests/browser/supervisor/supervisor-chip.test.tsx'],
  },
];

const onlyAt = process.argv.indexOf('--only');
const only = onlyAt >= 0 ? process.argv[onlyAt + 1] : undefined;
const chosen = only === undefined ? RUNS : RUNS.filter((run) => run.name === only);
if (chosen.length === 0) {
  process.stderr.write(`verify-supervisor: --only takes one of ${RUNS.map((run) => run.name).join(', ')}\n`);
  process.exit(2);
}

let status = 0;
const env = { ...process.env };
for (const run of chosen) {
  const result = spawnSync('pnpm', ['exec', 'vitest', 'run', ...run.args, '--reporter=verbose'], {
    cwd: root,
    stdio: 'inherit',
    env,
  });
  if (result.status !== 0) status = result.status ?? 1;
}
process.exit(status);
