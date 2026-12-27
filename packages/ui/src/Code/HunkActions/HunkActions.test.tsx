import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { HunkActions } from './HunkActions.tsx';

afterEach(cleanup);

const HUNK = t('ui.code.diff.hunkRange.other', { start: '12', end: '17' });

describe('HunkActions', () => {
  it('offers Accept and Reject while pending, in a group named by the hunk', async () => {
    const onDecision = vi.fn();
    render(<HunkActions hunkLabel={HUNK} decision="pending" onDecision={onDecision} />);
    expect(screen.getByRole('group', { name: HUNK })).toBeInTheDocument();
    const accept = screen.getByRole('button', { name: t('ui.code.diff.accept') });
    // Each button is described by its hunk, so "Accept" is never ambiguous among a file's hunks.
    expect(accept).toHaveAccessibleDescription(HUNK);
    await userEvent.click(accept);
    await userEvent.click(screen.getByRole('button', { name: t('ui.code.diff.reject') }));
    expect(onDecision.mock.calls).toEqual([['accepted'], ['rejected']]);
  });

  it('shows the decision in words once made', () => {
    const { rerender } = render(<HunkActions hunkLabel={HUNK} decision="accepted" onDecision={() => undefined} />);
    expect(screen.getByText(t('ui.code.diff.decision.accepted'))).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
    rerender(<HunkActions hunkLabel={HUNK} decision="rejected" />);
    expect(screen.getByText(t('ui.code.diff.decision.rejected'))).toBeInTheDocument();
  });

  it('is read-only without onDecision', () => {
    render(<HunkActions hunkLabel={HUNK} decision="pending" />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText(t('ui.code.diff.decision.pending'))).toBeInTheDocument();
  });

  it('with askNote, Reject opens a focused note: Enter rejects with it (Shift+Enter is a new line)', async () => {
    const user = userEvent.setup();
    const onDecision = vi.fn();
    render(<HunkActions hunkLabel={HUNK} decision="pending" onDecision={onDecision} askNote />);
    await user.click(screen.getByRole('button', { name: t('ui.code.diff.reject') }));
    expect(onDecision).not.toHaveBeenCalled();
    const note = screen.getByRole('textbox', { name: t('ui.code.diff.rejectNote.label') });
    expect(note).toHaveFocus();
    expect(note).toHaveAccessibleDescription(t('ui.code.diff.rejectNote.description'));
    // Still named by its hunk while the note is open.
    expect(screen.getByRole('group', { name: HUNK })).toContainElement(note);
    await user.keyboard('  keep the old name{Shift>}{Enter}{/Shift}not this one  {Enter}');
    expect(onDecision.mock.calls).toEqual([['rejected', 'keep the old name\nnot this one']]);
  });

  it('with askNote, the note is optional; Escape (or Cancel) goes back to Reject, deciding nothing', async () => {
    const user = userEvent.setup();
    const onDecision = vi.fn();
    render(<HunkActions hunkLabel={HUNK} decision="pending" onDecision={onDecision} askNote />);
    const reject = screen.getByRole('button', { name: t('ui.code.diff.reject') });
    await user.click(reject);
    await user.keyboard('never sent{Escape}');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByRole('button', { name: t('ui.code.diff.reject') })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('textbox', { name: t('ui.code.diff.rejectNote.label') })).toHaveValue('');
    await user.click(screen.getByRole('button', { name: t('ui.code.diff.rejectNote.cancel') }));
    await user.click(screen.getByRole('button', { name: t('ui.code.diff.reject') }));
    expect(onDecision).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: t('ui.code.diff.reject') }));
    expect(onDecision.mock.calls).toEqual([['rejected']]);
  });

  it('waits while disabled', () => {
    render(<HunkActions hunkLabel={HUNK} decision="pending" onDecision={() => undefined} disabled />);
    for (const button of screen.getAllByRole('button')) expect(button).toBeDisabled();
  });
});
