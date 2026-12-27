/**
 * verify-sessions (A2.3, L.4): the app's agent sessions over the runtime: the routes, a real turn of the agent loop
 * in the in-process engine (journal, resume, drain) and its prompts filed as approvals.
 *
 * Each test file runs on a SQLite database of its own (server/test/harness.ts); the archived server mode's Postgres
 * halves live on `archive/server-mode` (L.13).
 *
 *   node scripts/verify/sessions.ts
 *
 * Run it through the memory gate (heavy / rq); it starts a vitest process.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const FILES: readonly string[] = [
  'server/features/sessions/sessions-local.test.ts',
  'server/features/sessions/verify-local-agent-loop.test.ts',
];

const run = spawnSync('pnpm', ['exec', 'vitest', 'run', '--project', 'server', ...FILES, '--reporter=verbose'], {
  cwd: root,
  stdio: 'inherit',
  env: process.env,
});
process.exit(run.status ?? 1);
