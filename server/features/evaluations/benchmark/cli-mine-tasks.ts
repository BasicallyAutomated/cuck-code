/**
 * Proposes end-task benchmark candidates from a repository's history (A5.43; docs/architecture/quality-program.md §
 * The benchmark): commits whose subject is a conventional `fix`, `feat`, `refactor` or `test`, that touch at least one
 * test file and a bounded amount of other code. It only PROPOSES: a person writes each request and picks the judge,
 * and `scripts/bench/admit-task.ts` admits a task only when the reference passes its judge and the parent fails it.
 *
 *   node scripts/bench/mine-tasks.ts --repo <path> [--limit 600] [--max-lines 250] [--max-files 6] [--rev <branch>] [--out cands.json]
 */
import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { mineCandidates } from './repo-tasks.ts';

const { values } = parseArgs({
  options: {
    repo: { type: 'string' },
    limit: { type: 'string', default: '600' },
    'max-lines': { type: 'string', default: '250' },
    'max-files': { type: 'string', default: '6' },
    out: { type: 'string' },
    rev: { type: 'string' },
  },
});
if (values.repo === undefined) {
  process.stderr.write('--repo <path> is required (see the header of scripts/bench/mine-tasks.ts)\n');
  process.exit(64);
}
const candidates = await mineCandidates({
  repo: values.repo,
  limit: Number(values.limit),
  maxLines: Number(values['max-lines']),
  maxFiles: Number(values['max-files']),
  ...(values.rev === undefined ? {} : { rev: values.rev }),
});
const text = `${JSON.stringify(candidates, null, 2)}\n`;
if (values.out === undefined) process.stdout.write(text);
else await writeFile(values.out, text);
process.stderr.write(`mine-tasks: ${String(candidates.length)} candidates\n`);
