/**
 * verify-runs (ledger A4.1, A4.3, A4.4): multi-machine runs against the REAL stack — the server, a runner on this
 * machine's engine and a worker paired on the disposable VM — each claim with a mutant that must be caught. The
 * checks live with the feature (server/features/runs/verify/main.ts, which holds the claim table and the options),
 * because they drive the server itself; this is the gate's name for them.
 *
 *   node scripts/verify/runs.ts [--only <check,…>] [--no-mutants] [--no-stack] [--e2e] [--json <file>]
 *
 * Through `heavy --mem 8` (or rq). Roll the VM back after a session: `ssh $RIG_HYPERVISOR qm rollback $RIG_SCRATCH_VMID clean`.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { REPO_ROOT } from '../lib/paths.ts';

const result = spawnSync(
  process.execPath,
  [path.join(REPO_ROOT, 'server/features/runs/verify/main.ts'), ...process.argv.slice(2)],
  { cwd: REPO_ROOT, stdio: 'inherit' },
);
process.exitCode = result.status ?? 1;
