/**
 * verify-bench-repo (ledger A5.43): the end-task benchmark's repo-pinned tasks end to end on a fixture repository with
 * a planted task (no vendor, no billed call): admission with its negative control, isolated trees, the hidden judge,
 * tamper and canary, pass^3 and the paired delta, the bash-baseline and Claude Code harnesses, the spend stop
 * (server/features/evaluations/benchmark/verify-bench-repo.test.ts, vitest `server`).
 *
 *   node scripts/verify/bench-repo.ts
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
    'server/features/evaluations/benchmark/verify-bench-repo.test.ts',
    '--reporter=verbose',
  ],
  { cwd: root, stdio: 'inherit', env: { ...process.env } },
);
process.exit(run.status ?? 1);
