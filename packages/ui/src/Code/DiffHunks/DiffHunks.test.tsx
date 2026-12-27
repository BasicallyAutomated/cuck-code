import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { DiffHunk, FileEditHunk } from '../../types.ts';
import { DiffHunks } from './DiffHunks.tsx';
import { countDiffLines, firstChangedLine, hunkHeading, hunkRangeLabel, parseDiffLine } from './diff-lines.ts';

afterEach(cleanup);

const LABEL = t('gallery.codingEditor.diffHunks.label');

const HUNK: DiffHunk = {
  oldStart: 10,
  oldLines: 4,
  newStart: 10,
  newLines: 5,
  lines: [' function add(a, b)', '-  return a - b;', '+  // Adds.', '+  return a + b;', ' end', ' '],
};

const edit = (index: number, decision: FileEditHunk['decision'], hunk: DiffHunk = HUNK): FileEditHunk => ({
  ...hunk,
  index,
  decision,
  oldStart: hunk.oldStart + index * 20,
  newStart: hunk.newStart + index * 20,
});

describe('diff lines', () => {
  it('reads each line’s kind', () => {
    expect(parseDiffLine('+x')).toEqual({ kind: 'added', text: 'x' });
    expect(parseDiffLine('-x')).toEqual({ kind: 'removed', text: 'x' });
    expect(parseDiffLine(' x')).toEqual({ kind: 'context', text: 'x' });
    expect(parseDiffLine('\\ No newline at end of file').kind).toBe('context');
  });

  it('counts lines added and removed', () => {
    expect(countDiffLines([HUNK, HUNK])).toEqual({ added: 4, removed: 2 });
    expect(countDiffLines([])).toEqual({ added: 0, removed: 0 });
  });

  it('finds where a hunk’s change starts in the new text, and names its lines', () => {
    expect(firstChangedLine(HUNK)).toBe(11);
    expect(hunkRangeLabel(HUNK)).toBe(t('ui.code.diff.hunkRange.other', { start: '10', end: '14' }));
    expect(hunkHeading({ ...HUNK, newLines: 1 })).toBe(t('ui.code.diff.hunkHeading.one', { start: '10' }));
    // A hunk that only removes is named by the old text's lines.
    expect(hunkRangeLabel({ ...HUNK, newLines: 0, oldStart: 4, oldLines: 2 })).toBe(
      t('ui.code.diff.hunkRange.other', { start: '4', end: '5' }),
    );
  });
});

describe('DiffHunks', () => {
  it('lists each hunk with its range and its lines, marked and named', () => {
    render(<DiffHunks label={LABEL} hunks={[HUNK]} />);
    const list = screen.getByRole('list', { name: LABEL });
    const [item] = within(list).getAllByRole('listitem');
    expect(item).toHaveTextContent(t('ui.code.diff.hunkHeading.other', { start: '10', end: '14' }));
    expect(item).toHaveTextContent('return a + b;');
    // The kind is in words for assistive technology, not only in the mark and the colour.
    expect(within(item as HTMLElement).getAllByText(t('ui.code.diff.lineAdded'))).toHaveLength(2);
    expect(within(item as HTMLElement).getAllByText(t('ui.code.diff.lineRemoved'))).toHaveLength(1);
    // Plain hunks (no decision) have no decision controls.
    expect(screen.queryByRole('button', { name: t('ui.code.diff.accept') })).toBeNull();
  });

  it('decides a hunk by its index', async () => {
    const onHunkDecision = vi.fn();
    render(
      <DiffHunks label={LABEL} hunks={[edit(0, 'accepted'), edit(3, 'pending')]} onHunkDecision={onHunkDecision} />,
    );
    expect(screen.getByText(t('ui.code.diff.decision.accepted'))).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('ui.code.diff.reject') }));
    expect(onHunkDecision).toHaveBeenCalledWith(3, 'rejected');
  });

  it('waits while a decision is being sent', () => {
    render(<DiffHunks label={LABEL} hunks={[edit(0, 'pending')]} onHunkDecision={() => undefined} disabled />);
    expect(screen.getByRole('button', { name: t('ui.code.diff.accept') })).toBeDisabled();
  });

  it('folds a long hunk behind "Show more"', async () => {
    const long: DiffHunk = { ...HUNK, lines: Array.from({ length: 20 }, (_, i) => `+line ${String(i)}`) };
    render(<DiffHunks label={LABEL} hunks={[long]} collapsedLines={5} />);
    expect(screen.queryByText('line 6')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: t('ui.code.diff.showMore.other', { count: '15' }) }));
    expect(screen.getByText('line 19')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('ui.code.diff.showLess') }));
    expect(screen.queryByText('line 19')).toBeNull();
  });

  it('says when there is nothing to show', () => {
    render(<DiffHunks label={LABEL} hunks={[]} />);
    expect(screen.getByText(t('ui.code.diff.noChanges'))).toBeInTheDocument();
  });
});
