/**
 * verify-ai-accounts (ledger A1c.13, A4e.8): runs the AI accounts proof, with its mutants, on SQLite:
 * the API-key half (server/features/accounts/verify-ai-accounts.test.ts) and the subscription half
 * (server/features/engines/verify-ai-accounts-subscription.test.ts and
 * server/features/accounts/verify-ai-accounts-claude-key.test.ts, scripted stand-in binaries, no vendor key). The
 * checks run in the vitest `server` project; this runner propagates the exit code.
 *
 *   node scripts/verify/ai-accounts.ts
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
    'server/features/accounts/verify-ai-accounts.test.ts',
    // A2.35: the runtime's calls land with their session context; a task's spend is its sessions'.
    // A4e.8: Claude subscriptions run only as the project's account, isolated, never falling back.
    'server/features/engines/verify-ai-accounts-subscription.test.ts',
    // A4e.5 (2026-11-17): a person's own Anthropic key as a project's Claude Code account, per project AND
    // person; the key only in that run's environment; sign-in state from Claude Code's own answer.
    'server/features/accounts/verify-ai-accounts-claude-key.test.ts',
    '--reporter=verbose',
  ],
  { cwd: root, stdio: 'inherit', env: { ...process.env } },
);
process.exit(run.status ?? 1);
