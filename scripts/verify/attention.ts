/**
 * verify-attention (A2b.7 the attention inbox, A2b.12 batched questions, A2b.14 the morning brief): each rule is a
 * named check with a caught mutant, over the real server and database, a real turn of the runtime, and the page's
 * four states. The checks live in
 *   server/features/attention/verify-attention.test.ts   vitest `server` project (inbox, questions, brief, tenancy)
 *   tests/node/agent-runtime/questions.test.ts           vitest `node` project (a turn over `ask_later`; the mutant that blocks)
 *   tests/unit/features/attention/page.test.tsx          vitest `unit` project (inbox and brief × loading, empty, error, populated)
 * This runner runs them in turn; the e2e spec
 * (tests/e2e/shell/attention.spec.ts: both pages × four states × light and dark × desktop and phone) runs through
 * the browser shard.
 *
 *   node scripts/verify/attention.ts
 *
 * Run it through the memory gate (heavy / rq); it starts vitest processes.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

const RUNS: readonly { readonly project: string; readonly file: string }[] = [
  { project: 'server', file: 'server/features/attention/attention-local.test.ts' },
  { project: 'node', file: 'tests/node/agent-runtime/questions.test.ts' },
  { project: 'unit', file: 'tests/unit/features/attention/page.test.tsx' },
];

let status = 0;
const env = { ...process.env };
for (const run of RUNS) {
  const result = spawnSync(
    'pnpm',
    ['exec', 'vitest', 'run', '--project', run.project, run.file, '--reporter=verbose'],
    {
      cwd: root,
      stdio: 'inherit',
      env,
    },
  );
  if (result.status !== 0) status = result.status ?? 1;
}
process.exit(status);
