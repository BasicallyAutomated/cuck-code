/**
 * What the agent is told when the person did not take its edit whole (./review.ts): which hunks were left out, where
 * each is in the file now and its changed lines, and the person's note on any hunk. Without it a partly rejected
 * write answered a plain success and the agent believed its whole edit landed (rejected-hunks-not-told-to-agent).
 * Pure.
 */
import type { FileEditHunk } from '../../../src/api/contract/index.ts';

/** Hunks listed at most (then "and N more"), changed lines shown per hunk, characters per line and per note. */
const MOST_HUNKS = 12;
const MOST_LINES = 8;
const MOST_CHARS = 160;
const MOST_NOTE = 1000;

const clip = (text: string, most: number): string => (text.length > most ? `${text.slice(0, most - 1)}…` : text);

/** The lines of the file before the edit that a hunk changes (its first removed line, or where it inserts). */
function changedSpan(hunk: FileEditHunk): { readonly start: number; readonly end: number } {
  let line = Math.max(1, hunk.oldStart);
  let start: number | null = null;
  let end: number | null = null;
  for (const text of hunk.lines) {
    if (text.startsWith('-')) {
      start ??= line;
      end = line;
      line += 1;
    } else if (text.startsWith('+')) start ??= line;
    else if (text.startsWith(' ')) line += 1;
  }
  const first = start ?? Math.max(1, hunk.oldStart);
  return { start: first, end: end ?? first };
}

const plural = (count: number, one: string, other: string): string => (count === 1 ? one : other);

/**
 * The account of a decided edit of `path` for the agent; null when every hunk was accepted with no note (the write
 * answers as it always did). `hunks` in file order, each accepted or rejected; `notes` by hunk index.
 */
export function reviewFeedback(
  path: string,
  hunks: readonly FileEditHunk[],
  notes: ReadonlyMap<number, string>,
): string | null {
  const rejected = hunks.filter((hunk) => hunk.decision !== 'accepted').length;
  const told = hunks.filter((hunk) => hunk.decision !== 'accepted' || notes.has(hunk.index));
  if (told.length === 0) return null;
  const accepted = hunks.length - rejected;
  const lines: string[] = [];
  if (accepted === 0)
    lines.push(
      `The person rejected every change of this edit to ${path}: nothing was written, and ${path} is as it was.`,
    );
  else
    lines.push(
      `The person reviewed this edit to ${path} hunk by hunk and accepted ${String(accepted)} of ${String(hunks.length)} ` +
        `changes: ${path} on disk now has only the accepted ${plural(accepted, 'change', 'changes')}.`,
    );
  if (rejected > 0)
    lines.push(
      `The rejected ${plural(rejected, 'change was', 'changes were')} NOT made: do not say ` +
        `${plural(rejected, 'it was', 'they were')}, and do not make ${plural(rejected, 'it', 'them')} again as ` +
        `${plural(rejected, 'it was', 'they were')}; where the person left a note, it says what they want instead. Read ` +
        'the file before you change it again.',
    );
  // Where a hunk is on disk now: its place in the old file, moved by what the accepted hunks above it added or took.
  let shift = 0;
  const shifts = new Map<number, number>();
  for (const hunk of hunks) {
    shifts.set(hunk.index, shift);
    if (hunk.decision === 'accepted') shift += hunk.newLines - hunk.oldLines;
  }
  for (const hunk of told.slice(0, MOST_HUNKS)) {
    const moved = shifts.get(hunk.index) ?? 0;
    const { start, end } = changedSpan(hunk);
    const at = end > start ? `lines ${String(start + moved)}-${String(end + moved)}` : `line ${String(start + moved)}`;
    const how = hunk.decision === 'accepted' ? 'Accepted (written)' : 'Rejected (not written)';
    lines.push('', `${how}, at ${at} of ${path} as it is now:`);
    const changed = hunk.lines.filter((text) => text.startsWith('-') || text.startsWith('+'));
    for (const text of changed.slice(0, MOST_LINES)) lines.push(`  ${clip(text, MOST_CHARS)}`);
    if (changed.length > MOST_LINES)
      lines.push(
        `  (${String(changed.length - MOST_LINES)} more changed ${plural(changed.length - MOST_LINES, 'line', 'lines')})`,
      );
    const note = notes.get(hunk.index);
    if (note !== undefined) lines.push(`  The person's note: ${clip(note, MOST_NOTE)}`);
  }
  if (told.length > MOST_HUNKS) lines.push('', `And ${String(told.length - MOST_HUNKS)} more like these.`);
  return lines.join('\n');
}
