/**
 * verify-secrets (A3.14) and verify-project-backups (A4b.7), L.7: secrets by reference sealed under the app secret and
 * resolved by name at the exec seam, the records kept across launches, and project backups on this disk.
 *
 * Each test file runs on a SQLite database of its own (server/test/harness.ts); the archived server mode's Postgres
 * halves live on `archive/server-mode` (L.13).
 *
 *   node scripts/verify/project-secrets.ts
 *
 * Run it through the memory gate (heavy / rq); it starts a vitest process.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const FILES: readonly string[] = [
  'server/features/project-secrets/project-secrets-local.test.ts',
  'server/features/project-secrets/verify-local-records.test.ts',
  'server/features/backups/backups-local.test.ts',
];

const run = spawnSync('pnpm', ['exec', 'vitest', 'run', '--project', 'server', ...FILES, '--reporter=verbose'], {
  cwd: root,
  stdio: 'inherit',
  env: process.env,
});
process.exit(run.status ?? 1);
