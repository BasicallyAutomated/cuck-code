/**
 * Reading unified-diff hunks (`DiffHunk`: ` ` context, `-` removed, `+` added lines), shared by DiffHunks, DiffView,
 * DiffStat's callers and the agent's FileEditCard: counts, where a hunk's change starts, and its name in copy.
 */
import { t } from '../../adapters/strings.ts';
import type { CopyText } from '../../strings/copy-text.ts';
import type { DiffHunk } from '../../contract/app-contract.generated.ts';
import { formatCount } from '../../lib/count.ts';

export type DiffLineKind = 'context' | 'added' | 'removed';

/** A hunk line's kind and its text without the marker (a `\ No newline…` note counts as context). */
export function parseDiffLine(line: string): { readonly kind: DiffLineKind; readonly text: string } {
  const marker = line.charAt(0);
  if (marker === '+') return { kind: 'added', text: line.slice(1) };
  if (marker === '-') return { kind: 'removed', text: line.slice(1) };
  return { kind: 'context', text: marker === ' ' ? line.slice(1) : line };
}

/** Lines added and removed across hunks (what a DiffStat shows). */
export function countDiffLines(hunks: readonly DiffHunk[]): { readonly added: number; readonly removed: number } {
  let added = 0;
  let removed = 0;
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      const { kind } = parseDiffLine(line);
      if (kind === 'added') added += 1;
      else if (kind === 'removed') removed += 1;
    }
  }
  return { added, removed };
}

/**
 * The 1-based line, in the NEW text, where a hunk's change starts (after its leading context). A pure deletion
 * points at the line now after the removed ones.
 */
export function firstChangedLine(hunk: DiffHunk): number {
  let context = 0;
  for (const line of hunk.lines) {
    if (parseDiffLine(line).kind !== 'context') break;
    context += 1;
  }
  return Math.max(1, hunk.newStart + context);
}

/** The lines a hunk spans, in the new text (or the old one, for a hunk that only removes). */
function hunkSpan(hunk: DiffHunk): { readonly start: number; readonly end: number } {
  if (hunk.newLines > 0) return { start: hunk.newStart, end: hunk.newStart + hunk.newLines - 1 };
  return { start: hunk.oldStart, end: hunk.oldStart + Math.max(hunk.oldLines, 1) - 1 };
}

/** A hunk in a control's name: "line 12" or "lines 12–17" ("Accept lines 12–17"). */
export function hunkRangeLabel(hunk: DiffHunk): CopyText {
  const { start, end } = hunkSpan(hunk);
  return end <= start
    ? t('ui.code.diff.hunkRange.one', { start: formatCount(start) })
    : t('ui.code.diff.hunkRange.other', { start: formatCount(start), end: formatCount(end) });
}

/** A hunk's heading: "Line 12" or "Lines 12–17". */
export function hunkHeading(hunk: DiffHunk): CopyText {
  const { start, end } = hunkSpan(hunk);
  return end <= start
    ? t('ui.code.diff.hunkHeading.one', { start: formatCount(start) })
    : t('ui.code.diff.hunkHeading.other', { start: formatCount(start), end: formatCount(end) });
}
