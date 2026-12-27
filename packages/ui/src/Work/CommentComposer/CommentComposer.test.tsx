import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import userEvent from '@testing-library/user-event';
import { CommentComposer } from './CommentComposer.tsx';

afterEach(cleanup);

/** Test data stands in for catalog text. */
const c = (text: string): CopyText => text as CopyText;

describe('CommentComposer', () => {
  it('sends with the button or Mod+Enter, and not while empty', async () => {
    const onSubmit = vi.fn();
    const { rerender } = render(
      <CommentComposer label={c('Comment')} value="" onChange={vi.fn()} onSubmit={onSubmit} />,
    );
    expect(screen.getByRole('button', { name: t('ui.work.comments.submit') })).toBeDisabled();
    rerender(<CommentComposer label={c('Comment')} value="Hi" onChange={vi.fn()} onSubmit={onSubmit} />);
    await userEvent.click(screen.getByRole('button', { name: t('ui.work.comments.submit') }));
    screen.getByRole('textbox', { name: 'Comment' }).focus();
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });

  it('shows the attach toggle and the drop zone only with files', async () => {
    render(
      <CommentComposer
        label={c('Comment')}
        value=""
        onChange={vi.fn()}
        onSubmit={vi.fn()}
        files={{ items: [], onAdd: vi.fn(), onRemove: vi.fn() }}
      />,
    );
    const attach = screen.getByRole('button', { name: t('ui.work.comments.attach') });
    await userEvent.click(attach);
    expect(attach).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(t('ui.work.comments.files'))).toBeInTheDocument();
  });
});
