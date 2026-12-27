import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CheckpointPart } from '../../../../../src/api/contract/index.ts';
import { t } from '../../../../../src/copy/index.ts';
import { CheckpointCard } from './CheckpointCard.tsx';

afterEach(cleanup);

const LABEL = 'Before fixing add';

function checkpoint(restoredAt: string | null): CheckpointPart {
  return {
    type: 'checkpoint',
    id: 'part-cp',
    checkpointId: 'cp-1',
    label: LABEL,
    files: ['src/math.ts', 'src/math.test.ts'],
    createdAt: '2026-10-14T08:05:00Z',
    restoredAt,
  };
}

const cardName = t('ui.code.parts.cardName', { kind: t('ui.code.parts.kind.checkpoint'), subject: LABEL });
const statusOf = (card: HTMLElement): string | null =>
  card.querySelector('[data-ui="part-card-header"] [data-ui="status"]')?.textContent ?? null;
const restore = t('ui.code.parts.checkpoint.restore');

describe('CheckpointCard', () => {
  it('shows its label, how many files it holds, and lists them behind a toggle', async () => {
    const user = userEvent.setup();
    render(<CheckpointCard part={checkpoint(null)} />);
    const card = screen.getByRole('group', { name: cardName });
    expect(statusOf(card)).toBe(t('ui.code.parts.checkpoint.status.saved'));
    expect(within(card).getByText(t('ui.code.parts.checkpoint.files.other', { count: '2' }))).toBeInTheDocument();
    expect(within(card).queryByRole('list', { name: t('ui.code.parts.checkpoint.fileList') })).toBeNull();
    await user.click(within(card).getByRole('button', { name: t('ui.code.parts.checkpoint.showFiles') }));
    const files = within(card).getByRole('list', { name: t('ui.code.parts.checkpoint.fileList') });
    expect(
      within(files)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['src/math.ts', 'src/math.test.ts']);
    // Read-only without an action sink: the toggle is the only button.
    expect(within(card).queryByRole('button', { name: restore })).toBeNull();
  });

  it('asks before restoring, and restores with one restore action', async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(<CheckpointCard part={checkpoint(null)} onAction={onAction} />);
    await user.click(screen.getByRole('button', { name: restore }));
    const dialog = await screen.findByRole('alertdialog', { name: t('ui.code.parts.checkpoint.confirmTitle') });
    // Cancel first: nothing is sent.
    await user.click(within(dialog).getByRole('button', { name: t('ui.confirm.cancel') }));
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });
    expect(onAction).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: restore }));
    const again = await screen.findByRole('alertdialog', { name: t('ui.code.parts.checkpoint.confirmTitle') });
    await user.click(within(again).getByRole('button', { name: t('ui.code.parts.checkpoint.confirmLabel') }));
    expect(onAction).toHaveBeenCalledWith({ kind: 'restore', checkpointId: 'cp-1' });
  });

  it('says when it was restored, and Restore waits while a restore is sent', () => {
    render(<CheckpointCard part={checkpoint('2026-10-14T08:21:00Z')} onAction={vi.fn()} busy />);
    const card = screen.getByRole('group', { name: cardName });
    expect(statusOf(card)).toBe(t('ui.code.parts.checkpoint.status.restored'));
    expect(card.querySelectorAll('time')).toHaveLength(2);
    expect(within(card).getByRole('button', { name: restore })).toHaveAttribute('aria-busy', 'true');
  });
});
