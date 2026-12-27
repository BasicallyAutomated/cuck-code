/**
 * verify-benchmark (ledger A4b.10): the OpenCode head-to-head benchmark end to end with a recorded provider (no vendor,
 * no billed call): the app's own agent and the OpenCode adapter over the scripted `opencode serve` stand-in, judged
 * by each task's tests, the report and the gate with its negative control and mutants
 * (server/features/evaluations/benchmark/verify-benchmark.test.ts, vitest `server`).
 *
 *   node scripts/verify/benchmark.ts
 *
 * Run it through the memory gate (heavy / rq); it starts a vitest process.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

const run = spawnSync(
  'pnpm',
  [
    'exec',
    'vitest',
    'run',
    '--project',
    'server',
    'server/features/evaluations/benchmark/verify-benchmark.test.ts',
    '--reporter=verbose',
  ],
  { cwd: root, stdio: 'inherit', env: { ...process.env } },
);
process.exit(run.status ?? 1);
