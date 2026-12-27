/**
 * verify-mcp-write-scopes (ledger A4e.3, with A4e.1, A4e.7, A4e.10): the MCP server's write rule, with its mutants,
 * on SQLite: server/features/mcp/mcp-local.test.ts (vitest `server` project), connections limited to the projects
 * they name. The archived server mode's suites (verify-mcp-write-scopes, mcp) live on `archive/server-mode`; this
 * runner propagates the exit code.
 *
 *   node scripts/verify/mcp-write-scopes.ts
 *
 * Run it through the memory gate (heavy / rq); it starts a vitest process.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

const run = spawnSync(
  'pnpm',
  ['exec', 'vitest', 'run', '--project', 'server', 'server/features/mcp/mcp-local.test.ts', '--reporter=verbose'],
  { cwd: root, stdio: 'inherit', env: { ...process.env } },
);
process.exit(run.status ?? 1);
