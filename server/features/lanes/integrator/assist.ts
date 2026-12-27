/**
 * The integrator's merge help for an agent's own merges (backlog E1-lanes-git-04): `merge_branch` merges a branch into
 * the session's checked-out branch with git, and on a conflict hands back what the merge queue's integrator knows.
 *
 *  - Each conflicted file's hunks in diff3 form (ours / base / theirs, ./conflicts.ts › renderHunks, bounded).
 *  - Hunks the integrator's judge resolves by rule (./conflicts.ts › judge) are written resolved when `resolve` is on;
 *    a file left with no real hunk is staged. The rest stays for the agent, markers and all.
 *  - Generated files (packages/agent-runtime/src/checks/diff-lines.ts › isGeneratedFile) are never judged or offered
 *    for a hand-merge: they are named with the command that regenerates them, when one is known.
 *  - `continue` stages the files the agent resolved (a both-changed text file with no marker left) and commits the
 *    merge only when nothing is unmerged AND no conflict marker was added; `abort` is `git merge --abort`.
 *
 * Nothing is forced: a dirty tree is refused before the merge starts, a conflicted start never commits, and nothing
 * here passes `--force`, resets or checks out anything.
 */
import { lstat, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isGeneratedFile } from '../../../../packages/agent-runtime/src/checks/diff-lines.ts';
import { realFolder } from '../../git/real-path.ts';
import type { GitRunner, GitRunResult } from '../../git/runner.ts';
import { readConflicts, renderHunks, type TrivialRule } from './conflicts.ts';

export type MergeAction = 'merge' | 'continue' | 'abort';

export interface MergeAssistInput {
  /** The repository's working tree (the session's folder or lane tree). */
  readonly dir: string;
  readonly action: MergeAction;
  /** The branch or commit to merge in (`merge` only). */
  readonly branch: string | null;
  /** Write the judge's resolution of trivial hunks. */
  readonly resolve: boolean;
  /** Who a merge commit is by. */
  readonly identity: { readonly name: string; readonly email: string };
}

export interface ConflictedFile {
  readonly file: string;
  /** git's two-letter status (`UU` both changed, `AA` both added, `UD`/`DU` deleted on one side, …). */
  readonly status: string;
  /** text: hunks to resolve · generated: regenerate it · other: decide with git (deleted on one side, binary). */
  readonly kind: 'text' | 'generated' | 'other';
  readonly hunks: number;
  readonly diff3: string | null;
  readonly regenerate: string | null;
}

export interface MergeAssistResult {
  readonly outcome: 'merged' | 'fast_forward' | 'up_to_date' | 'conflicted' | 'resolved' | 'aborted' | 'refused';
  readonly head: string | null;
  /** Files the judge resolved completely (staged), with the rules it used. */
  readonly resolvedByRule: readonly { readonly file: string; readonly rules: readonly TrivialRule[] }[];
  /** Files still unmerged. */
  readonly conflicts: readonly ConflictedFile[];
  readonly message: string;
}

const UNMERGED = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']);
const ADDED_MARKER = /^\+(?:<{7}|>{7})(?: |$)/;

const LOCKFILES: Readonly<Record<string, string>> = {
  'pnpm-lock.yaml': 'pnpm install',
  'package-lock.json': 'npm install',
  'npm-shrinkwrap.json': 'npm install',
  'yarn.lock': 'yarn install',
  'bun.lock': 'bun install',
  'bun.lockb': 'bun install',
  'Cargo.lock': 'cargo generate-lockfile',
  'go.sum': 'go mod tidy',
  'poetry.lock': 'poetry lock',
  'uv.lock': 'uv lock',
  'Pipfile.lock': 'pipenv lock',
  'Gemfile.lock': 'bundle install',
  'composer.lock': 'composer update --lock',
};

/** The command that regenerates a generated file: a lockfile's package manager, or what its header says to run. */
export function regenerateCommand(file: string, text: string): string | null {
  const lock = LOCKFILES[path.posix.basename(file)];
  if (lock !== undefined) return lock;
  const head = text.split('\n').slice(0, 12).join('\n');
  return /\b(?:run|by running|regenerate with)\s+`([^`\n]+)`/i.exec(head)?.[1] ?? null;
}

const result = (
  outcome: MergeAssistResult['outcome'],
  message: string,
  rest: Partial<Omit<MergeAssistResult, 'outcome' | 'message'>> = {},
): MergeAssistResult => ({ outcome, head: null, resolvedByRule: [], conflicts: [], message, ...rest });

/** The conflicted file's text when it is a regular file inside `dir` (never through a symlink), else null. */
async function textOf(dir: string, file: string): Promise<{ readonly full: string; readonly text: string } | null> {
  const root = realFolder(dir);
  const full = path.resolve(root, file);
  const parent = realFolder(path.dirname(full));
  if (!full.startsWith(root + path.sep) || (parent !== root && !parent.startsWith(root + path.sep))) return null;
  try {
    if (!(await lstat(full)).isFile()) return null;
    const text = await readFile(full, 'utf8');
    return text.includes('\0') ? null : { full, text };
  } catch {
    return null;
  }
}

export async function assistMerge(runner: GitRunner, input: MergeAssistInput): Promise<MergeAssistResult> {
  const { dir } = input;
  const env = {
    GIT_AUTHOR_NAME: input.identity.name,
    GIT_AUTHOR_EMAIL: input.identity.email,
    GIT_COMMITTER_NAME: input.identity.name,
    GIT_COMMITTER_EMAIL: input.identity.email,
  };
  const git = (args: readonly string[]): Promise<GitRunResult> => runner.run(dir, args, { env });
  const head = async (): Promise<string | null> => {
    const run = await git(['rev-parse', '-q', '--verify', 'HEAD']);
    return run.code === 0 ? run.stdout.trim() : null;
  };
  const merging = async (): Promise<boolean> => (await git(['rev-parse', '-q', '--verify', 'MERGE_HEAD'])).code === 0;

  if (input.action === 'abort') {
    if (!(await merging())) return result('refused', 'no merge is in progress');
    const run = await git(['merge', '--abort']);
    if (run.code !== 0) return result('refused', `git merge --abort failed: ${run.stderr.trim()}`);
    return result('aborted', 'the merge was aborted; the tree is back where it was', { head: await head() });
  }

  if (input.action === 'merge') {
    const branch = input.branch?.trim() ?? '';
    if (branch === '' || branch.startsWith('-')) return result('refused', 'name the branch or commit to merge');
    if (await merging()) {
      return result('refused', 'a merge is already in progress: continue it (no branch) or abort it');
    }
    if ((await git(['rev-parse', '-q', '--verify', `${branch}^{commit}`])).code !== 0) {
      return result('refused', `no such branch or commit: ${branch}`);
    }
    const dirty = await git(['status', '--porcelain', '--untracked-files=no']);
    if (dirty.code !== 0) return result('refused', `not a git repository here: ${dirty.stderr.trim()}`);
    if (dirty.stdout.trim() !== '') {
      return result('refused', 'the tree has uncommitted changes: commit them first, so the merge can be undone');
    }
    const before = await head();
    const run = await git(['-c', 'merge.conflictStyle=diff3', 'merge', '--no-commit', '--no-edit', branch]);
    if (!(await merging())) {
      if (run.code !== 0) return result('refused', `git did not merge: ${(run.stderr || run.stdout).trim()}`);
      const after = await head();
      return after === before
        ? result('up_to_date', `already up to date with ${branch}`, { head: after })
        : result('fast_forward', `fast-forwarded to ${branch}`, { head: after });
    }
    const report = await conflictsIn(input, git, false);
    if (report.conflicts.length > 0) return report;
    if (report.resolvedByRule.length > 0) return report;
    return commit(git, head);
  }

  if (!(await merging())) return result('refused', 'no merge is in progress: name a branch to merge');
  const report = await conflictsIn(input, git, true);
  return report.conflicts.length > 0 ? report : commit(git, head);
}

/** The files whose staged text adds a conflict marker line `ref` does not have (null: the diff failed). */
async function markedAgainst(
  git: (args: readonly string[]) => Promise<GitRunResult>,
  ref: string,
): Promise<Set<string> | null> {
  const diff = await git(['diff', '--cached', '--no-color', '--no-ext-diff', '--no-renames', '-U0', ref]);
  if (diff.code !== 0) return null;
  const marked = new Set<string>();
  let file = '';
  for (const line of diff.stdout.split('\n')) {
    if (line.startsWith('+++ ')) file = line.replace(/^\+\+\+ (b\/)?/, '');
    else if (ADDED_MARKER.test(line)) marked.add(file);
  }
  return marked;
}

/**
 * Commits the merge in progress, unless a conflict marker was added: a marker line neither side had (a marker line
 * one branch already carries, a test's fixture, is not one).
 */
async function commit(
  git: (args: readonly string[]) => Promise<GitRunResult>,
  head: () => Promise<string | null>,
): Promise<MergeAssistResult> {
  const ours = await markedAgainst(git, 'HEAD');
  const theirs = await markedAgainst(git, 'MERGE_HEAD');
  const marked = ours === null || theirs === null ? null : [...ours].filter((file) => theirs.has(file));
  if (marked === null || marked.length > 0) {
    return result(
      'refused',
      `not committed: conflict markers are still in ${marked === null ? 'the merge' : marked.join(', ')}; resolve them and continue`,
    );
  }
  const run = await git(['commit', '-q', '--no-edit']);
  if (run.code !== 0) {
    return result('refused', `the merge did not commit (it is still in progress): ${run.stderr.trim()}`);
  }
  return result('merged', 'merged and committed', { head: await head() });
}

/** The unmerged files, judged; `handResolved`: a both-changed text file with no marker left is staged. */
async function conflictsIn(
  input: MergeAssistInput,
  git: (args: readonly string[]) => Promise<GitRunResult>,
  handResolved: boolean,
): Promise<MergeAssistResult> {
  const status = await git(['status', '--porcelain', '-z', '--untracked-files=no']);
  const entries = status.stdout.split('\0');
  const unmerged: { readonly file: string; readonly code: string }[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i] ?? '';
    const code = entry.slice(0, 2);
    if (UNMERGED.has(code)) unmerged.push({ file: entry.slice(3), code });
    else if (code.startsWith('R') || code.startsWith('C')) i += 1;
  }
  const resolvedByRule: { file: string; rules: readonly TrivialRule[] }[] = [];
  const conflicts: ConflictedFile[] = [];
  const stage = (file: string) => git(['add', '--', file]);
  for (const { file, code } of unmerged) {
    const read = await textOf(input.dir, file);
    const other: ConflictedFile = { file, status: code, kind: 'other', hunks: 0, diff3: null, regenerate: null };
    if (isGeneratedFile(file, read?.text ?? '')) {
      conflicts.push({ ...other, kind: 'generated', regenerate: regenerateCommand(file, read?.text ?? '') });
      continue;
    }
    if (read === null || (code !== 'UU' && code !== 'AA')) {
      conflicts.push(other);
      continue;
    }
    let judged = readConflicts(file, read.text);
    if (judged.hunks.length === 0) {
      if (handResolved && (await stage(file)).code === 0) continue;
      conflicts.push(other);
      continue;
    }
    if (input.resolve && judged.rules.length > 0) {
      const rules = judged.rules;
      if (judged.resolved !== null) {
        await writeFile(read.full, judged.resolved);
        if ((await stage(file)).code === 0) {
          resolvedByRule.push({ file, rules });
          continue;
        }
      } else {
        await writeFile(read.full, judged.partial);
        judged = readConflicts(file, judged.partial);
        resolvedByRule.push({ file, rules });
      }
    }
    const left = input.resolve ? judged.real : judged.hunks;
    conflicts.push({
      ...other,
      kind: 'text',
      hunks: left.length,
      diff3: renderHunks(left, 'ours', 'theirs'),
    });
  }
  const staged = resolvedByRule.filter((done) => !conflicts.some((open) => open.file === done.file));
  if (conflicts.length === 0) {
    return result(
      'resolved',
      `every conflict was resolved by rule (${staged.map((done) => done.file).join(', ')}): review them, then call again with no branch to commit the merge`,
      { resolvedByRule },
    );
  }
  return result('conflicted', summary(conflicts, staged), { resolvedByRule, conflicts });
}

function summary(conflicts: readonly ConflictedFile[], staged: readonly { readonly file: string }[]): string {
  const lines = [
    `${String(conflicts.length)} file(s) still conflicted. Fix each below (edit the hunks, never leave a marker), then call again with no branch: resolved files are staged and the merge is committed.`,
  ];
  if (staged.length > 0) lines.push(`Resolved by rule and staged: ${staged.map((done) => done.file).join(', ')}.`);
  for (const file of conflicts) {
    if (file.kind === 'generated') {
      const how = file.regenerate === null ? 'its generator' : `\`${file.regenerate}\``;
      lines.push(
        `${file.file} is generated: do not hand-merge it. Take one side (git checkout --ours -- ${file.file}), regenerate with ${how}, then git add it.`,
      );
    } else if (file.kind === 'other') {
      lines.push(
        `${file.file} (${file.status}): no text hunks (deleted on one side or binary): decide with git add / git rm.`,
      );
    } else lines.push(file.diff3 ?? '');
  }
  return lines.join('\n');
}
