/**
 * verify-workflows (A4g.7): workflows saved, versioned, promoted and run through the REAL server and a REAL sandbox
 * (this machine's Docker, the coding image): a repeat-until loop stops at its max, an edited workflow re-runs only
 * the changed steps, workflow code never runs in the server's process, a Frontier step inside a loop without a
 * reason is refused, and a saved workflow is versioned and promotable; each check with a mutant it catches. The checks
 * live in server/features/workflows/verify-workflows.ts; this runner launches them.
 *
 *   node scripts/verify/workflows.ts
 *
 * Run it through the memory gate (heavy / rq, `--rig <docker-host>`: it needs the Docker socket and the image).
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

const run = spawnSync('node', ['server/features/workflows/verify-workflows.ts'], {
  cwd: root,
  stdio: 'inherit',
  env: process.env,
});
process.exit(run.status ?? 1);
