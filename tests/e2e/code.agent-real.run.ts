/**
 * Runs the agent against the REAL server (./code.agent-real.spec.ts, A2.3) hermetically: the stack's own SQLite
 * database, the spec headless on Chromium through ./code.agent-real.config.ts, and everything it writes under
 * test-results/code-agent-real/. Needs Docker and the coding image `cc-sandbox-node:24` (server/features/code/sandbox).
 *
 *   node tests/e2e/code.agent-real.run.ts      (through the memory gate: the job dispatcher, on the quieter Linux VM)
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const run = spawnSync('pnpm', ['exec', 'playwright', 'test', '-c', 'tests/e2e/code.agent-real.config.ts'], {
  cwd: root,
  stdio: 'inherit',
});
process.exit(run.status ?? 1);
