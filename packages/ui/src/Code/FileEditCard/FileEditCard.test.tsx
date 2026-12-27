import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileEditHunk, FileEditPart } from '../../../../../src/api/contract/index.ts';
import { t } from '../../../../../src/copy/index.ts';
import { FileEditCard } from './FileEditCard.tsx';

afterEach(cleanup);

const PATH = 'src/math.ts';

function hunk(index: number, lines: readonly string[], decision: FileEditHunk['decision']): FileEditHunk {
  return {
    index,
    oldStart: 3 + index * 10,
    newStart: 3 + index * 10,
    oldLines: lines.filter((line) => !line.startsWith('+')).length,
    newLines: lines.filter((line) => !line.startsWith('-')).length,
    lines,
    decision,
  };
}

function edit(status: FileEditPart['status'], decisions: readonly FileEditHunk['decision'][]): FileEditPart {
  return {
    type: 'file_edit',
    id: 'edit-1',
    path: PATH,
    action: 'modify',
    baseHash: 'sha256:0',
    hunks: [
      hunk(
        0,
        [' export function add(a, b) {', '-  return a - b;', '+  return a + b;', ' }'],
        decisions[0] ?? 'pending',
      ),
      hunk(1, [' /**', '- * Adds.', '+ * Adds two numbers.', '+ * Both finite.', '  */'], decisions[1] ?? 'pending'),
    ],
    status,
    summary: 'add() adds now.',
    resultHash: null,
  };
}

const cardName = t('ui.code.parts.cardName', { kind: t('ui.code.parts.kind.file_edit'), subject: PATH });
const statusOf = (card: HTMLElement): string | null =>
  card.querySelector('[data-ui="part-card-header"] [data-ui="status"]')?.textContent ?? null;

describe('FileEditCard', () => {
  it('waits for review: the attention edge, the summary and the size of the change in words', () => {
    render(<FileEditCard part={edit('pending', [])} onAction={vi.fn()} />);
    const card = screen.getByRole('group', { name: cardName });
    expect(card).toHaveAttribute('data-emphasis', 'attention');
    expect(statusOf(card)).toBe(t('ui.code.parts.fileEdit.status.pending'));
    expect(within(card).getByText('add() adds now.')).toBeInTheDocument();
    expect(within(card).getByText(t('ui.code.parts.fileEdit.action.modify'))).toBeInTheDocument();
    expect(
      within(card).getByText(
        `${t('ui.code.diff.added.other', { count: '3' })}, ${t('ui.code.diff.removed.other', { count: '2' })}`,
      ),
    ).toBeInTheDocument();
  });

  it('accepts or rejects the whole edit as one edit action', async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(<FileEditCard part={edit('pending', [])} onAction={onAction} />);
    await user.click(screen.getByRole('button', { name: t('ui.code.parts.fileEdit.acceptAll') }));
    expect(onAction).toHaveBeenLastCalledWith({ kind: 'edit', editId: 'edit-1', decision: 'accept' });
    await user.click(screen.getByRole('button', { name: t('ui.code.parts.fileEdit.rejectAll') }));
    expect(onAction).toHaveBeenLastCalledWith({ kind: 'edit', editId: 'edit-1', decision: 'reject' });
  });

  it('decides one hunk by its index', async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(<FileEditCard part={edit('pending', ['accepted', 'pending'])} onAction={onAction} />);
    // The first hunk is decided already: only the second offers its buttons.
    const accepts = screen.getAllByRole('button', { name: t('ui.code.diff.accept') });
    expect(accepts).toHaveLength(1);
    // Reject first opens the hunk's note for the agent (optional); Reject there decides it.
    await user.click(screen.getByRole('button', { name: t('ui.code.diff.reject') }));
    expect(onAction).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: t('ui.code.diff.reject') }));
    expect(onAction).toHaveBeenLastCalledWith({
      kind: 'edit',
      editId: 'edit-1',
      hunks: [{ index: 1, decision: 'rejected' }],
    });
    expect(screen.getByText(t('ui.code.diff.decision.accepted'), { exact: false })).toBeInTheDocument();
  });

  it("a hunk rejected with a note sends it as that hunk's comment (told to the agent)", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(<FileEditCard part={edit('pending', ['accepted', 'pending'])} onAction={onAction} />);
    await user.click(screen.getByRole('button', { name: t('ui.code.diff.reject') }));
    await user.keyboard('keep the old name{Enter}');
    expect(onAction).toHaveBeenLastCalledWith({
      kind: 'edit',
      editId: 'edit-1',
      hunks: [{ index: 1, decision: 'rejected', comment: 'keep the old name' }],
    });
  });

  it('waits while a decision is being sent', () => {
    render(<FileEditCard part={edit('pending', [])} onAction={vi.fn()} busy />);
    expect(screen.getByRole('button', { name: t('ui.code.parts.fileEdit.acceptAll') })).toBeDisabled();
    expect(screen.getByRole('button', { name: t('ui.code.parts.fileEdit.rejectAll') })).toBeDisabled();
    for (const button of screen.getAllByRole('button', { name: t('ui.code.diff.accept') })) {
      expect(button).toBeDisabled();
    }
  });

  it('is read-only without an action sink, and once applied says how', () => {
    const { rerender } = render(<FileEditCard part={edit('pending', [])} />);
    expect(screen.queryByRole('button')).toBeNull();
    rerender(<FileEditCard part={edit('applied', ['accepted', 'rejected'])} onAction={vi.fn()} />);
    const card = screen.getByRole('group', { name: cardName });
    expect(card).toHaveAttribute('data-emphasis', 'default');
    expect(statusOf(card)).toBe(t('ui.code.parts.fileEdit.status.partial'));
    expect(within(card).queryByRole('button', { name: t('ui.code.parts.fileEdit.acceptAll') })).toBeNull();
    rerender(<FileEditCard part={edit('rejected', ['rejected', 'rejected'])} />);
    expect(statusOf(screen.getByRole('group', { name: cardName }))).toBe(t('ui.code.parts.fileEdit.status.rejected'));
  });

  it('opens the whole file’s diff with Review', async () => {
    const onOpenDiff = vi.fn();
    render(<FileEditCard part={edit('applied', ['accepted', 'accepted'])} onOpenDiff={onOpenDiff} />);
    await userEvent.setup().click(screen.getByRole('button', { name: t('ui.code.parts.fileEdit.review') }));
    expect(onOpenDiff).toHaveBeenCalledOnce();
  });
});
