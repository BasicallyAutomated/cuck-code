/**
 * verify-written-tools (A2.9): a tool the agent writes for itself runs in the project's sandbox through the
 * REAL runner (this machine's Docker, the coding image), never in the hub's process; an in-process host refuses it and
 * an always-yes gate is caught. The checks live in server/features/tools/verify-written-tools.ts; this runner launches
 * them.
 *
 *   node scripts/verify/written-tools.ts
 *
 * Run it through the memory gate (heavy / rq, `--rig <docker-host>`: it needs the Docker socket and the image).
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

const run = spawnSync('node', ['server/features/tools/verify-written-tools.ts'], {
  cwd: root,
  stdio: 'inherit',
  env: process.env,
});
process.exit(run.status ?? 1);
