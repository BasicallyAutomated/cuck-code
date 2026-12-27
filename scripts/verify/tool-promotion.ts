/**
 * verify-tool-promotion (A5.6): an agent-written tool promoted after review to the project or organisation library,
 * versioned, and run by a later session in the sandbox through the REAL runner, never in the server's process.
 * The checks live in server/features/tools/verify-tool-promotion.ts; this runner launches them.
 *
 *   node scripts/verify/tool-promotion.ts
 *
 * Run it through the memory gate (heavy / rq, `--rig <docker-host>`: it needs the Docker socket and the image).
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

const run = spawnSync('node', ['server/features/tools/verify-tool-promotion.ts'], {
  cwd: root,
  stdio: 'inherit',
  env: process.env,
});
process.exit(run.status ?? 1);
