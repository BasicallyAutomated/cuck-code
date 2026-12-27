/**
 * verify-queue (A2b.1): the durable queue on SQLite — parking on a spent budget, a used-up strict
 * pool and a pinned account at its limit, each resumed once it clears (with its mutant); the claim as one
 * compare-and-swap (the negative control: a claim that is not durable doubles a run) and the checkpoint committed
 * with its effect (with its mutant); and the queue kept across launches of the real engine (verify-local-queue).
 * The checks live in server/features/work-queue/ (vitest `server` project).
 *
 *   node scripts/verify/queue.ts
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
    'server/features/work-queue/verify-queue-claim.test.ts',
    'server/features/work-queue/verify-local-queue.test.ts',
    'server/features/work-queue/queue-local.test.ts',
    '--reporter=verbose',
  ],
  { cwd: root, stdio: 'inherit', env: { ...process.env } },
);
process.exit(run.status ?? 1);
