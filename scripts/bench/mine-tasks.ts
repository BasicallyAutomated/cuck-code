/**
 * Proposes end-task benchmark candidates from a repository's history (A5.43; docs/architecture/quality-program.md §
 * The benchmark): commits whose subject is a conventional `fix`, `feat`, `refactor` or `test`, that touch at least one
 * test file and a bounded amount of other code. It only PROPOSES: a person writes each request and picks the judge,
 * and `scripts/bench/admit-task.ts` admits a task only when the reference passes its judge and the parent fails it.
 *
 *   node scripts/bench/mine-tasks.ts --repo <path> [--limit 600] [--max-lines 250] [--max-files 6] [--rev <branch>] [--out cands.json]
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../../server/features/evaluations/benchmark/cli-mine-tasks.ts', import.meta.url));
const run = spawnSync(process.execPath, ['--no-warnings', cli, ...process.argv.slice(2)], { stdio: 'inherit' });
process.exit(run.status ?? 1);
