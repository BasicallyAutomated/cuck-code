/**
 * What a project's repository says about a fetched branch: how far apart they are and what a merge would meet. Reads
 * only, except `mergeInto`. All of it works from commits already fetched, so none of it needs the network.
 */
import type { OnlineRepoCommit } from '../../../src/api/contract/online-repos.ts';
import { GitServiceError } from '../git/errors.ts';
import type { GitRunner } from '../git/runner.ts';

const MAX_COMMITS = 20;
const MAX_FILES = 200;

export interface Distance {
  readonly incoming: number;
  readonly outgoing: number;
  readonly commits: readonly OnlineRepoCommit[];
  readonly conflicts: readonly string[];
  readonly unrelated: boolean;
}

/** One git call in the project's folder; a failure is an error with what git said. */
export async function git(runner: GitRunner, dir: string, args: readonly string[]): Promise<string> {
  const run = await runner.run(dir, args);
  if (run.code !== 0) throw new GitServiceError('git_error', `git ${args[0] ?? ''} failed`, { stderr: run.stderr });
  return run.stdout;
}

export async function commitOf(runner: GitRunner, dir: string, ref: string): Promise<string | null> {
  const run = await runner.run(dir, ['rev-parse', '--verify', '-q', `${ref}^{commit}`]);
  return run.code === 0 ? run.stdout.trim() : null;
}

/** The files a merge of `theirs` into HEAD stops on (none: it is clean). Writes objects only, never a file. */
async function conflictsWith(runner: GitRunner, dir: string, theirs: string): Promise<string[]> {
  const run = await runner.run(dir, [
    'merge-tree',
    '--write-tree',
    '--name-only',
    '--no-messages',
    '-z',
    'HEAD',
    theirs,
  ]);
  if (run.code === 0) return [];
  if (run.code !== 1) throw new GitServiceError('git_error', 'git merge-tree failed', { stderr: run.stderr });
  // The tree's id comes first, then each file once per stage it conflicts in.
  return [...new Set(run.stdout.split('\0').slice(1).filter(Boolean))].slice(0, MAX_FILES);
}

export async function distanceTo(runner: GitRunner, dir: string, theirs: string): Promise<Distance> {
  const counts = (await git(runner, dir, ['rev-list', '--left-right', '--count', `HEAD...${theirs}`])).trim();
  const [outgoing = 0, incoming = 0] = counts.split(/\s+/).map(Number);
  const unrelated = (await runner.run(dir, ['merge-base', 'HEAD', theirs])).code !== 0;
  if (incoming === 0) return { incoming, outgoing, commits: [], conflicts: [], unrelated };
  const range = [`--max-count=${String(MAX_COMMITS)}`, '--format=%H%x1f%cI%x1f%s%x1e', `HEAD..${theirs}`];
  const commits = (await git(runner, dir, ['log', ...range]))
    .split('\x1e')
    .map((record) => record.trim().split('\x1f'))
    .flatMap(([sha, at, title]): OnlineRepoCommit[] =>
      sha === undefined || at === undefined || sha === ''
        ? []
        : [{ sha, title: title ?? '', at: new Date(at).toISOString() }],
    );
  const conflicts = unrelated ? [] : await conflictsWith(runner, dir, theirs);
  return { incoming, outgoing, commits, conflicts, unrelated };
}

/** The files with changes not committed yet (untracked ones too) that a merge of `theirs` would write over. */
export async function unsavedInTheWay(runner: GitRunner, dir: string, theirs: string): Promise<string[]> {
  const names = async (args: readonly string[]) => (await git(runner, dir, args)).split('\0').filter(Boolean);
  const base = (await git(runner, dir, ['merge-base', 'HEAD', theirs])).trim();
  const changing = new Set(await names(['diff', '--name-only', '--no-renames', '-z', base, theirs]));
  const unsaved = [
    ...(await names(['diff', '--name-only', '--no-renames', '-z', 'HEAD'])),
    ...(await names(['ls-files', '--others', '-z'])),
  ];
  return [...new Set(unsaved)].filter((file) => changing.has(file)).slice(0, MAX_FILES);
}

const WHO = ['GIT_AUTHOR', 'GIT_COMMITTER'] as const;

/** Merges `theirs` into the checked-out branch. The caller looked first; if git still stops, nothing is left changed. */
export async function mergeInto(
  runner: GitRunner,
  dir: string,
  theirs: string,
  message: string,
  person: { readonly name: string; readonly email: string },
): Promise<void> {
  const env = Object.fromEntries(
    WHO.flatMap((who) => [
      [`${who}_NAME`, person.name],
      [`${who}_EMAIL`, person.email],
    ]),
  );
  const run = await runner.run(dir, ['merge', '--no-verify', '--no-autostash', '-q', '-m', message, theirs], { env });
  if (run.code === 0) return;
  if ((await commitOf(runner, dir, 'MERGE_HEAD')) !== null) await runner.run(dir, ['merge', '--abort']);
  throw new GitServiceError('conflict', 'git could not merge it', { stderr: run.stderr });
}
