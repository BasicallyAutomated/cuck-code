/**
 * verify-triggers (A2b.5, A2b.6, L.6): the app's triggers and outputs on its own SQLite file: schedules, incoming
 * and outgoing webhooks, a fired session's outputs and monitors, through the real routes.
 *
 * Each test file runs on a SQLite database of its own (server/test/harness.ts); the archived server mode's Postgres
 * halves live on `archive/server-mode` (L.13).
 *
 *   node scripts/verify/triggers.ts
 *
 * Run it through the memory gate (heavy / rq); it starts a vitest process.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const FILES: readonly string[] = ['server/features/triggers/triggers-local.test.ts'];

const run = spawnSync('pnpm', ['exec', 'vitest', 'run', '--project', 'server', ...FILES, '--reporter=verbose'], {
  cwd: root,
  stdio: 'inherit',
  env: process.env,
});
process.exit(run.status ?? 1);
