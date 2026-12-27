import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import userEvent from '@testing-library/user-event';
import { ReviewPrompt } from './ReviewPrompt.tsx';

afterEach(cleanup);

/** Test data stands in for catalog text. */
const c = (text: string): CopyText => text as CopyText;

describe('ReviewPrompt', () => {
  it('approves in one press', async () => {
    const onApprove = vi.fn();
    render(<ReviewPrompt title={c('Review it')} onApprove={onApprove} onRequestChanges={vi.fn()} />);
    expect(screen.getByRole('region', { name: 'Review it' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('ui.work.review.approve') }));
    expect(onApprove).toHaveBeenCalledOnce();
  });

  it('asks for a note before sending changes, focusing the note field', async () => {
    const onRequestChanges = vi.fn();
    render(<ReviewPrompt title={c('Review it')} onApprove={vi.fn()} onRequestChanges={onRequestChanges} />);
    await userEvent.click(screen.getByRole('button', { name: t('ui.work.review.requestChanges') }));
    const note = screen.getByRole('textbox', { name: t('ui.work.review.note') });
    expect(note).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: t('ui.work.review.send') }));
    expect(onRequestChanges).not.toHaveBeenCalled();
    expect(screen.getByText(t('ui.work.review.noteRequired'))).toBeInTheDocument();
    await userEvent.type(note, '  Shorter please ');
    await userEvent.click(screen.getByRole('button', { name: t('ui.work.review.send') }));
    expect(onRequestChanges).toHaveBeenCalledWith('Shorter please');
  });
});
