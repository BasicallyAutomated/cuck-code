/**
 * verify-engines (ledger A4e.4, A4e.9): Claude Code and OpenCode as engines, relayed both ways, their permission
 * prompts as cards, their reported cost on the ledger, each check with a mutant, on SQLite, with
 * scripted stand-in binaries and no vendor key (server/features/engines/verify-engines.test.ts, vitest `server`).
 *
 *   node scripts/verify/engines.ts
 *
 * Run it through the memory gate (heavy / rq); it starts a vitest process.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

const run = spawnSync(
  'pnpm',
  [
    'exec',
    'vitest',
    'run',
    '--project',
    'server',
    'server/features/engines/verify-engines.test.ts',
    '--reporter=verbose',
  ],
  { cwd: root, stdio: 'inherit', env: { ...process.env } },
);
process.exit(run.status ?? 1);
