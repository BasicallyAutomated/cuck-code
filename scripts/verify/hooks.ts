/**
 * verify-hooks (A5.2): a project's hooks run in its sandbox through the REAL runner (this machine's Docker, the coding
 * image), never in the server's process; a blocking hook refuses the call with its message; an imported hook stays
 * off until reviewed. The checks live in server/features/hooks/verify-hooks.ts; this runner launches them.
 *
 *   node scripts/verify/hooks.ts
 *
 * Run it through the memory gate (heavy / rq, `--rig <docker-host>`: it needs the Docker socket and the image).
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

const run = spawnSync('node', ['server/features/hooks/verify-hooks.ts'], {
  cwd: root,
  stdio: 'inherit',
  env: process.env,
});
process.exit(run.status ?? 1);
