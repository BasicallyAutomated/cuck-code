/**
 * verify-borrow (A2.10): a chat session borrows a sandbox through the REAL runner (this machine's Docker,
 * the coding image) and hands it to a project. The checks live in server/features/sessions/verify-borrow.ts; this runner launches them.
 *
 *   node scripts/verify/borrow.ts
 *
 * Run it through the memory gate (heavy / rq, `--rig <docker-host>`: it needs the Docker socket and the image).
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

const run = spawnSync('node', ['server/features/sessions/verify-borrow.ts'], {
  cwd: root,
  stdio: 'inherit',
  env: process.env,
});
process.exit(run.status ?? 1);
