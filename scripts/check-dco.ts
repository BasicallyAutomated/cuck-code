/**
 * check-dco (`pnpm check:dco`) — every commit of a contribution carries the Developer Certificate of Origin sign-off
 * (CONTRIBUTING.md § Sign your work): a `Signed-off-by: Name <email>` trailer whose name and email are the commit's
 * author's. `git commit -s` writes it. A maintainer runs it over an incoming branch before taking it:
 *
 *   node scripts/check-dco.ts --range <base>..<head>     (default: main..HEAD)
 *
 * Merge commits are skipped (they carry no new work of their own). Exit 1 names each commit that fails and why.
 */
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { REPO_ROOT } from './lib/paths.ts';

export interface CommitInfo {
  readonly sha: string;
  readonly authorName: string;
  readonly authorEmail: string;
  readonly parents: number;
  readonly message: string;
}

export interface DcoProblem {
  readonly sha: string;
  readonly reason: 'no-sign-off' | 'sign-off-is-not-the-author';
}

const SIGN_OFF = /^Signed-off-by:\s*(.+?)\s*<([^<>\s]+)>\s*$/gim;

export function signOffs(message: string): { name: string; email: string }[] {
  return [...message.matchAll(SIGN_OFF)].map((match) => ({ name: match[1] ?? '', email: match[2] ?? '' }));
}

export function checkCommit(commit: CommitInfo): DcoProblem | null {
  if (commit.parents > 1) return null;
  const offs = signOffs(commit.message);
  if (offs.length === 0) return { sha: commit.sha, reason: 'no-sign-off' };
  const author = offs.some(
    (off) =>
      off.email.toLowerCase() === commit.authorEmail.toLowerCase() && off.name.trim() === commit.authorName.trim(),
  );
  return author ? null : { sha: commit.sha, reason: 'sign-off-is-not-the-author' };
}

/** The commits of `range` (oldest first), read with NUL separators so any message survives. */
export function commitsIn(range: string, root: string = REPO_ROOT): CommitInfo[] {
  const out = execFileSync('git', ['log', '--reverse', '--format=%H%x00%an%x00%ae%x00%P%x00%B%x00%x01', range], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return out
    .split('\x01')
    .map((record) => record.replace(/^\n/, ''))
    .filter((record) => record.length > 0)
    .map((record) => {
      const [sha = '', authorName = '', authorEmail = '', parents = '', message = ''] = record.split('\0');
      return { sha, authorName, authorEmail, parents: parents.split(' ').filter(Boolean).length, message };
    });
}

export function checkRange(range: string, root: string = REPO_ROOT): { checked: number; problems: DcoProblem[] } {
  const commits = commitsIn(range, root);
  return {
    checked: commits.length,
    problems: commits.map(checkCommit).filter((problem): problem is DcoProblem => problem !== null),
  };
}

function main(): void {
  const { values } = parseArgs({ options: { range: { type: 'string' }, root: { type: 'string' } } });
  const range = values.range ?? 'main..HEAD';
  const { checked, problems } = checkRange(range, values.root ?? REPO_ROOT);
  if (problems.length === 0) {
    console.log(`check-dco: ${String(checked)} commit(s) in ${range}, every one signed off by its author`);
    return;
  }
  console.error(`check-dco: ${String(problems.length)} of ${String(checked)} commit(s) in ${range} fail:`);
  for (const problem of problems)
    console.error(
      `  ${problem.sha.slice(0, 12)}  ${problem.reason === 'no-sign-off' ? 'no Signed-off-by trailer' : 'the Signed-off-by is not the author'}`,
    );
  console.error(
    'fix: `git commit --amend -s` (or `git rebase --signoff <base>`), as the commit author (CONTRIBUTING.md).',
  );
  process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
