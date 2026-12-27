/**
 * The "Imported" commit (A2d.2; DESIGN.md § Legacy project import, step 1: "an existing `.git` keeps its full history;
 * otherwise a repo is created with one Imported commit"). A project that came in without a `.git` gets a repository
 * whose first commit holds everything that landed, made through the git service (`CuckGitService.commit`, the single
 * sink for git writes): the Conventional Commit check, the secret scan over what is staged, and the provenance trailers
 * all apply. The secret scan of the import (./secrets.ts) has run before, so the commit's own scan finds nothing; if it
 * still does, nothing is committed and the item stays `pending` with the reason.
 *
 * `main` is a protected branch: only the merge queue moves it. A repository with no commit yet has no `main` to move,
 * so this one commit is made with a service instance that protects nothing, and only after checking that HEAD is
 * unborn; every later commit goes through the project's own service, with `main` protected.
 *
 * Git runs on the hub here, like the sample project's start (server/features/code/sample.ts): the repository was just
 * made by `git init` with no hooks and no configuration from the project, so there is nothing of the project's to run.
 * Hooks are off (`runHooks: false`) for the same reason.
 */
import path from 'node:path';
import { EnvPolicy } from '../../../packages/tool-host/src/policy/env.ts';
import { GitServiceError } from '../git/errors.ts';
import { localGitRunner, type GitRunner } from '../git/runner.ts';
import { CuckGitService } from '../git/service.ts';
import type { Person } from '../git/trailers.ts';

export const IMPORTED_MESSAGE = 'chore(import): Imported';
export const IMPORT_BRANCH = 'main';
/** The trailer that names the import item a commit came from. */
export const IMPORT_TRAILER = 'Cuck-Import';

export type HistoryOutcome =
  | { readonly history: 'imported'; readonly sha: string; readonly note: null }
  | { readonly history: 'pending'; readonly sha: null; readonly note: string };

/** The hub's git, with the scrubbed environment (never the hub's own secrets). */
export function hubGitRunner(): GitRunner {
  return localGitRunner({ env: new EnvPolicy().build(process.env) });
}

async function git(runner: GitRunner, dir: string, args: readonly string[]): Promise<string> {
  const run = await runner.run(dir, args);
  if (run.code !== 0) throw new GitServiceError('git_error', `git ${args[0] ?? ''} failed`, { stderr: run.stderr });
  return run.stdout;
}

/** The branch the project's folder has checked out (null: not a repository, or a detached head). */
export async function currentBranch(dir: string, runner: GitRunner = hubGitRunner()): Promise<string | null> {
  const run = await runner.run(dir, ['symbolic-ref', '--short', '-q', 'HEAD']);
  const branch = run.stdout.trim();
  return run.code === 0 && branch !== '' ? branch : null;
}

/**
 * Makes the project's first commit, "Imported", holding every file in `dir`. Idempotent: a repository that already
 * has a commit made by this item (a resumed import) answers that commit.
 */
export async function importedCommit(
  dir: string,
  itemId: string,
  person: Person | null,
  dataFolder: string,
  runner: GitRunner = hubGitRunner(),
): Promise<HistoryOutcome> {
  const head = await runner.run(dir, ['rev-parse', '--verify', '-q', 'HEAD^{commit}']);
  if (head.code === 0) {
    const sha = head.stdout.trim();
    const message = await git(runner, dir, ['show', '-s', '--format=%B', sha]);
    if (message.includes(`${IMPORT_TRAILER}: ${itemId}`)) return { history: 'imported', sha, note: null };
    return { history: 'pending', sha: null, note: 'The project already has a commit; nothing was added.' };
  }
  await git(runner, dir, ['init', '--quiet', `--initial-branch=${IMPORT_BRANCH}`]);
  const service = new CuckGitService({
    runner,
    repoRoot: dir,
    worktreesDir: path.join(dir, dataFolder, 'worktrees'),
    person,
    protectedBranches: [],
    runHooks: false,
  });
  try {
    const { sha } = await service.commit({
      worktree: dir,
      message: IMPORTED_MESSAGE,
      paths: null,
      trailers: { [IMPORT_TRAILER]: itemId },
    });
    return { history: 'imported', sha, note: null };
  } catch (error) {
    if (error instanceof GitServiceError && error.code === 'secret_found') {
      return {
        history: 'pending',
        sha: null,
        note: 'The commit was refused: something in the files still looks like a secret. Nothing was committed.',
      };
    }
    if (error instanceof GitServiceError && error.code === 'nothing_to_commit') {
      return { history: 'pending', sha: null, note: 'There were no files to commit.' };
    }
    throw error;
  }
}

/** Paths per git call (an argument list stays far below any system's limit). */
const PATHS_PER_CALL = 200;

/**
 * Which of `files` HEAD already commits with exactly the text the folder holds (the secret step leaves those as they
 * are: ./secrets.ts `keepCommitted`). Empty when the folder has no commit (a project that came without history gets
 * its "Imported" commit only after the scan, so nothing of it is history yet). Content is compared the way git would
 * stage it (`hash-object` with the folder's own attributes) against HEAD's blob; a file git cannot answer for is left
 * out, so it is redacted as before.
 */
export async function committedUnchanged(
  dir: string,
  files: readonly string[],
  runner: GitRunner = hubGitRunner(),
): Promise<Set<string>> {
  const unchanged = new Set<string>();
  const candidates = files.filter((file) => !file.includes('\n') && !file.includes('\0'));
  if (candidates.length === 0) return unchanged;
  const head = await runner.run(dir, ['rev-parse', '--verify', '-q', 'HEAD^{commit}']);
  if (head.code !== 0) return unchanged;
  for (let start = 0; start < candidates.length; start += PATHS_PER_CALL) {
    const chunk = candidates.slice(start, start + PATHS_PER_CALL);
    const tree = await runner.run(dir, ['ls-tree', '-r', '-z', '--full-tree', 'HEAD', '--', ...chunk]);
    if (tree.code !== 0) continue;
    const committed = new Map<string, string>();
    for (const record of tree.stdout.split('\0')) {
      const match = /^(100644|100755) blob ([0-9a-f]{40,64})\t(.+)$/s.exec(record);
      if (match?.[2] !== undefined && match[3] !== undefined) committed.set(match[3], match[2]);
    }
    const paths = chunk.filter((file) => committed.has(file));
    if (paths.length === 0) continue;
    const hashed = await runner.run(dir, ['hash-object', '--stdin-paths'], { stdin: `${paths.join('\n')}\n` });
    if (hashed.code !== 0) continue;
    const hashes = hashed.stdout.trim().split('\n');
    paths.forEach((file, index) => {
      if (hashes[index] === committed.get(file)) unchanged.add(file);
    });
  }
  return unchanged;
}
