/**
 * The two versions of a file a review shows (DiffView takes whole texts): rebuilt from the file as it is now and the
 * change's hunks, so no extra request is needed. A pending or rejected agent edit has not touched the file yet (the
 * file is the original, the hunks applied give the proposal); an applied one has (the hunks undone give the
 * original); a working-tree change undoes git's hunks the same way. When hunks no longer fit the file (it changed
 * since), the review shows the file on both sides rather than a wrong diff.
 */
import type { DiffHunk, FileEditPart } from '../../../api/contract/index.ts';
import { applyHunks } from '../../../../packages/tool-host/src/lib/diff.ts';

/** The hunks that turn the new text back into the old one. */
export function invertHunks(hunks: readonly DiffHunk[]): DiffHunk[] {
  return hunks.map((hunk) => ({
    oldStart: hunk.newStart,
    oldLines: hunk.newLines,
    newStart: hunk.oldStart,
    newLines: hunk.oldLines,
    lines: hunk.lines.map((line) =>
      line.startsWith('+') ? `-${line.slice(1)}` : line.startsWith('-') ? `+${line.slice(1)}` : line,
    ),
  }));
}

export interface DiffVersions {
  readonly original: string;
  readonly modified: string;
}

/** An agent edit's before and after, from the file's current text. */
export function editVersions(part: FileEditPart, current: string): DiffVersions {
  if (part.status !== 'applied') {
    return { original: current, modified: applyHunks(current, part.hunks) ?? current };
  }
  const applied = part.hunks.filter((hunk) => hunk.decision !== 'rejected');
  return { original: applyHunks(current, invertHunks(applied)) ?? current, modified: current };
}

/** A working-tree change's before (the index) and after (the file now), from git's hunks. */
export function changeVersions(hunks: readonly DiffHunk[], current: string): DiffVersions {
  return { original: applyHunks(current, invertHunks(hunks)) ?? current, modified: current };
}
