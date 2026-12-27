/**
 * The change the fresh-context reviewer reads (A5.48; docs/architecture/code-review.md): one unified diff of the
 * files a turn changed, built from the project's tool host, never from the coder's transcript.
 *
 *  - `changeOf`: per changed path, `git.diff` of the working tree against where the TURN started (its checkpoint's
 *    ref; HEAD when there is none), so a commit the coder made before it stopped is still in the change; a path git
 *    has nothing for (a new untracked file, or no git at all) is read whole and shown as added; a path that cannot
 *    be read is listed as gone. Bounded: each file and the whole diff have a size cap, smaller files go first (one
 *    large file cannot crowd the rest out), and every cut (ours or git's) sets `truncated` and is said in the text.
 *  - `diffFromSteps`: the edits a turn's own file tools made (`write_file`, `edit_file`), for a caller with no tool
 *    host (the ladder's no-tests review): the calls' inputs are the change, the model's words around them are not.
 *  - `changedLinesOf`: the new-side lines each file's hunks touch, so a finding can be anchored to the change.
 */
import type { ToolHostPort } from '../ports.ts';
import type { Step } from '../types.ts';

/** One file of the change, as hunks (`+`, `-`, ` ` prefixed lines). */
export interface ChangedFile {
  readonly path: string;
  readonly status: 'added' | 'modified' | 'deleted' | 'renamed' | 'unknown';
  readonly hunks: readonly ChangeHunk[];
}

export interface ChangeHunk {
  readonly oldStart: number;
  readonly oldLines: number;
  readonly newStart: number;
  readonly newLines: number;
  readonly lines: readonly string[];
}

export interface Change {
  readonly files: readonly ChangedFile[];
  /** The unified diff the reviewer is given (bounded). */
  readonly text: string;
  /** Whether a cap cut it. */
  readonly truncated: boolean;
}

/** The whole diff's cap (characters), and one file's. */
export const MAX_DIFF_CHARS = 60_000;
export const MAX_FILE_DIFF_CHARS = 20_000;
/** A new file read whole is shown up to this many lines. */
const MAX_ADDED_LINES = 800;

const header = (hunk: ChangeHunk): string =>
  `@@ -${String(hunk.oldStart)},${String(hunk.oldLines)} +${String(hunk.newStart)},${String(hunk.newLines)} @@`;

/** One file as unified-diff text. */
export function fileDiffText(file: ChangedFile): string {
  const head = [`--- a/${file.path}`, `+++ b/${file.path}`];
  if (file.status === 'deleted' && file.hunks.length === 0) return [...head, '(the file was deleted)'].join('\n');
  return [...head, ...file.hunks.flatMap((hunk) => [header(hunk), ...hunk.lines])].join('\n');
}

/**
 * The files as one bounded diff text, smallest diff first: with a total cap, a large file early (a reformat, padding)
 * would otherwise push every later file's change out; each file is capped on its own as well.
 */
export function changeText(files: readonly ChangedFile[]): { readonly text: string; readonly truncated: boolean } {
  const parts: string[] = [];
  let used = 0;
  let truncated = false;
  const sized = files.map((file) => ({ file, size: fileDiffText(file).length }));
  sized.sort((a, b) => a.size - b.size || a.file.path.localeCompare(b.file.path));
  for (const { file } of sized) {
    let text = fileDiffText(file);
    if (text.length > MAX_FILE_DIFF_CHARS) {
      text = `${text.slice(0, MAX_FILE_DIFF_CHARS)}\n(… the rest of ${file.path}'s diff was cut)`;
      truncated = true;
    }
    if (used + text.length > MAX_DIFF_CHARS) {
      parts.push(`(… ${String(files.length - parts.length)} more changed files were cut)`);
      truncated = true;
      break;
    }
    parts.push(text);
    used += text.length;
  }
  return { text: parts.join('\n'), truncated };
}

const addedFile = (path: string, content: string): ChangedFile & { readonly cut: boolean } => {
  const lines = content.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const shown = lines.slice(0, MAX_ADDED_LINES);
  return {
    cut: lines.length > shown.length,
    path,
    status: 'added',
    hunks: [
      {
        oldStart: 0,
        oldLines: 0,
        newStart: shown.length === 0 ? 0 : 1,
        newLines: shown.length,
        lines: [
          ...shown.map((line) => `+${line}`),
          ...(lines.length > shown.length ? [` (… ${String(lines.length - shown.length)} more lines)`] : []),
        ],
      },
    ],
  };
};

/** The turn's change through the tool host: git against `base` (the turn's start; HEAD by default) per path, else
 * the working tree's own diff (untracked files), else the file read whole, else gone. */
export async function changeOf(
  host: ToolHostPort | null,
  changedPaths: readonly string[],
  signal: AbortSignal,
  base: string | null = null,
): Promise<Change> {
  const paths = [...new Set(changedPaths)].sort();
  if (host === null || paths.length === 0) return { files: [], text: '', truncated: false };
  const files: ChangedFile[] = [];
  let truncated = false;
  const gitDiff = async (path: string, against: string | null) => {
    const input = against === null ? { path, contextLines: 3 } : { path, base: against, contextLines: 3 };
    const answer = await host.call({ tool: 'git.diff', input }, { signal }).catch(() => null);
    if (answer?.ok !== true) return null;
    if (answer.output.truncated) truncated = true;
    return answer.output.files;
  };
  const read = (path: string) => host.call({ tool: 'fs.read', input: { path } }, { signal }).catch(() => null);
  for (const path of paths) {
    // Against the turn's start first (a checkpoint ref that no longer resolves falls back to HEAD). git leaves a new
    // untracked file out of that, but not out of the working tree's own diff (where untracked files are added).
    let entries = base === null ? null : await gitDiff(path, base);
    // A file untracked when the turn started is in the checkpoint but not in the index: git calls it deleted while
    // it is still there. The working tree's own diff says what it is.
    if (entries?.some((entry) => entry.status === 'deleted') === true && (await read(path))?.ok === true)
      entries = await gitDiff(path, null);
    entries ??= await gitDiff(path, 'HEAD');
    // Nothing against the base: the file is unchanged since then, or untracked (new). Only the second is taken from
    // the working tree's own diff (an older uncommitted edit there is not this turn's change).
    if (entries !== null && entries.length === 0)
      entries = (await gitDiff(path, null))?.filter((entry) => entry.status === 'added') ?? [];
    if (entries !== null) {
      for (const entry of entries.filter((file) => !file.binary))
        files.push({ path: entry.path, status: entry.status, hunks: entry.hunks.map((hunk) => ({ ...hunk })) });
      continue;
    }
    // No git here: the file read whole, as added, or listed as gone.
    const whole = await read(path);
    if (whole?.ok === true && !whole.output.binary) {
      const { cut, ...file } = addedFile(path, whole.output.content);
      if (cut) truncated = true;
      files.push(file);
    } else if (whole?.ok === false) files.push({ path, status: 'deleted', hunks: [] });
  }
  const text = changeText(files);
  return { files, text: text.text, truncated: truncated || text.truncated };
}

interface WriteInput {
  readonly path?: unknown;
  readonly content?: unknown;
}
interface EditInput {
  readonly path?: unknown;
  readonly old_string?: unknown;
  readonly new_string?: unknown;
}

const lines = (text: string): string[] => {
  const split = text.split('\n');
  if (split.at(-1) === '') split.pop();
  return split;
};

/**
 * The edits a turn's file tools made, as a diff (no line numbers are known: each hunk is anchored at 0). Only
 * successful `write_file` and `edit_file` calls count; nothing the model said is included.
 */
export function diffFromSteps(steps: readonly Step[]): Change {
  const files = new Map<string, ChangeHunk[]>();
  let cut = false;
  for (const step of steps) {
    if (step.kind !== 'tool' || !step.outcome.ok) continue;
    const { name, input } = step.call;
    if (name === 'write_file') {
      const write = input as WriteInput;
      if (typeof write.path !== 'string' || typeof write.content !== 'string') continue;
      const all = lines(write.content);
      const added = all.slice(0, MAX_ADDED_LINES);
      const more = all.length - added.length;
      if (more > 0) cut = true;
      files.set(write.path, [
        {
          oldStart: 0,
          oldLines: 0,
          newStart: 1,
          newLines: added.length,
          lines: [...added.map((l) => `+${l}`), ...(more > 0 ? [` (… ${String(more)} more lines)`] : [])],
        },
      ]);
    } else if (name === 'edit_file') {
      const edit = input as EditInput;
      if (typeof edit.path !== 'string' || typeof edit.old_string !== 'string' || typeof edit.new_string !== 'string')
        continue;
      const removed = lines(edit.old_string);
      const added = lines(edit.new_string);
      const hunk: ChangeHunk = {
        oldStart: 0,
        oldLines: removed.length,
        newStart: 0,
        newLines: added.length,
        lines: [...removed.map((l) => `-${l}`), ...added.map((l) => `+${l}`)],
      };
      files.set(edit.path, [...(files.get(edit.path) ?? []), hunk]);
    }
  }
  const changed = [...files.entries()].map(([path, hunks]): ChangedFile => ({ path, status: 'modified', hunks }));
  const { text, truncated } = changeText(changed);
  return { files: changed, text, truncated: truncated || cut };
}

/** Per file, the new-side line numbers its hunks span (context included): where a finding may point. */
export function changedLinesOf(files: readonly ChangedFile[]): ReadonlyMap<string, readonly [number, number][]> {
  const spans = new Map<string, [number, number][]>();
  for (const file of files) {
    const ranges = file.hunks
      .filter((hunk) => hunk.newLines > 0)
      .map((hunk): [number, number] => [hunk.newStart, hunk.newStart + hunk.newLines - 1]);
    spans.set(file.path, ranges);
  }
  return spans;
}

/** The two sides of one file's hunks (the lines removed and kept, the lines added and kept): what flags compare. */
export function sidesOf(file: ChangedFile): { readonly before: string | null; readonly after: string | null } {
  const before = file.hunks.flatMap((hunk) => hunk.lines.filter((l) => !l.startsWith('+')).map((l) => l.slice(1)));
  const after = file.hunks.flatMap((hunk) => hunk.lines.filter((l) => !l.startsWith('-')).map((l) => l.slice(1)));
  return {
    before: file.status === 'added' ? null : before.join('\n'),
    after: file.status === 'deleted' ? null : after.join('\n'),
  };
}
