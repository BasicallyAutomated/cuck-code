/**
 * verify-working-policy (A4g.14): every session starts with the working policy, and `run_tests` follows the project's
 * setting by itself. The checks and mutants live in server/features/tools/verify-working-policy.ts (server code, its
 * own types); this runner starts them. It edits source for its mutants (and restores it): never run it beside another
 * run in the same tree.
 *
 *   node scripts/verify/working-policy.ts     (through rq or heavy, about 3 GB; needs git and node only)
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const run = spawnSync(process.execPath, ['server/features/tools/verify-working-policy.ts', ...process.argv.slice(2)], {
  cwd: root,
  stdio: 'inherit',
});
process.exit(run.status ?? 1);
