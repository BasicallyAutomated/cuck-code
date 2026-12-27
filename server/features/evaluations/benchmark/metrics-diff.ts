/**
 * The agent's change as a diff, and its size against the reference (A5.43; docs/architecture/quality-program.md § The
 * benchmark). The diff is read from the attempt's tree before the judge's files are written (`agentPatch`: every
 * change, untracked files included, against the parent commit), so the judge never counts as the agent's.
 *
 *  - changed lines (tests, lockfiles, prose and generated files left out, as the reference's were);
 *  - the ratio to the reference's changed lines;
 *  - scope creep: files the agent changed that the reference did not (tests the agent added are not creep).
 */
import { git } from './isolation.ts';
import { isNoisePath, isTestPath } from './repo-tasks.ts';

export interface Hunk {
  readonly removed: readonly string[];
  readonly added: readonly string[];
}

export interface FilePatch {
  readonly path: string;
  readonly status: 'added' | 'modified' | 'deleted';
  readonly hunks: readonly Hunk[];
}

/** A unified diff (`git diff --unified=0`) read into files and hunks. Binary files carry no hunk. */
export function parsePatch(text: string): FilePatch[] {
  const files: { path: string; status: FilePatch['status']; hunks: { removed: string[]; added: string[] }[] }[] = [];
  let current: (typeof files)[number] | null = null;
  let hunk: { removed: string[]; added: string[] } | null = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) {
      const match = / b\/(.*)$/.exec(line);
      current = { path: match?.[1] ?? '', status: 'modified', hunks: [] };
      files.push(current);
      hunk = null;
      continue;
    }
    if (current === null) continue;
    if (line.startsWith('new file mode')) current.status = 'added';
    else if (line.startsWith('deleted file mode')) current.status = 'deleted';
    else if (line.startsWith('+++ ') || line.startsWith('--- ')) continue;
    else if (line.startsWith('@@')) {
      hunk = { removed: [], added: [] };
      current.hunks.push(hunk);
    } else if (hunk !== null && line.startsWith('+')) hunk.added.push(line.slice(1));
    else if (hunk !== null && line.startsWith('-')) hunk.removed.push(line.slice(1));
  }
  return files;
}

/** Every change in `dir` against `parent` (untracked files included; the index is left holding them). */
export async function agentPatch(dir: string, parent: string): Promise<FilePatch[]> {
  await git(dir, ['add', '--all', '--', '.']);
  const text = await git(dir, ['diff', '--cached', '--no-color', '--no-renames', '--unified=0', parent, '--', '.']);
  return parsePatch(text);
}

export interface DiffSize {
  /** Changed lines outside tests, lockfiles, prose and generated files. */
  readonly changedLines: number;
  /** Changed lines in test files (the agent's own tests). */
  readonly testLines: number;
  readonly files: readonly string[];
  /** changedLines / the reference's (null when the reference changed none). */
  readonly ratio: number | null;
  /** Non-test files the agent changed that the reference did not. */
  readonly outOfScope: readonly string[];
}

const linesOf = (patch: FilePatch): number =>
  patch.hunks.reduce((sum, hunk) => sum + hunk.added.length + hunk.removed.length, 0);

/** The size of the agent's change, against the reference's. */
export function diffSize(
  patches: readonly FilePatch[],
  reference: { readonly files: readonly string[]; readonly changedLines: number },
  ignore: readonly string[] = [],
): DiffSize {
  const counted = patches.filter((patch) => !ignore.includes(patch.path) && !isNoisePath(patch.path));
  const code = counted.filter((patch) => !isTestPath(patch.path));
  const changedLines = code.reduce((sum, patch) => sum + linesOf(patch), 0);
  const testLines = counted.filter((patch) => isTestPath(patch.path)).reduce((sum, patch) => sum + linesOf(patch), 0);
  const known = new Set(reference.files);
  return {
    changedLines,
    testLines,
    files: counted.map((patch) => patch.path),
    ratio: reference.changedLines === 0 ? null : changedLines / reference.changedLines,
    outOfScope: code.map((patch) => patch.path).filter((file) => !known.has(file)),
  };
}
