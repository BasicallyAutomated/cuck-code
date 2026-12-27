/**
 * multiplayer-3m (ledger A4.6): a real multiplayer run across three machines (the server host, the scratch VM as a
 * Linux worker and a Windows PC as a Windows worker), recorded live, torn down to nothing on all three, with the
 * negative control of a client machine lost mid-run. The run lives with the feature (server/features/runs/verify/
 * multiplayer-3m.ts, which drives the server itself); this is the gate's name for it.
 *
 *   CC_WINDOWS_WORKER_SSH=<user@host> node scripts/verify/multiplayer-3m.ts
 *
 * Through the dispatcher on the main build host (Docker), holding the VM's lock (CC_SCRATCH_LOCK);
 * roll the VM back after (`ssh "$RIG_HYPERVISOR" qm rollback "$RIG_SCRATCH_VMID" clean`). The Windows PC's part goes
 * through the dispatcher's `run --class windows` by itself.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { REPO_ROOT } from '../lib/paths.ts';

const result = spawnSync(
  process.execPath,
  [path.join(REPO_ROOT, 'server/features/runs/verify/multiplayer-3m.ts'), ...process.argv.slice(2)],
  { cwd: REPO_ROOT, stdio: 'inherit' },
);
process.exitCode = result.status ?? 1;
