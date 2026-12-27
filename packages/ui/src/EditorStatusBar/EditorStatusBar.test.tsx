import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { EditorStatusBar } from './EditorStatusBar.tsx';

afterEach(cleanup);

describe('EditorStatusBar', () => {
  it('counts the words and characters of its text', () => {
    render(<EditorStatusBar text="two words" />);
    expect(screen.getByText(t('ui.documentEditor.words.other', { count: '2' }))).toBeInTheDocument();
    expect(screen.getByText(t('ui.documentEditor.characters.other', { count: '9' }))).toBeInTheDocument();
  });

  it('says where saving stands, with Retry after a failure', async () => {
    const retry = vi.fn();
    const { rerender } = render(<EditorStatusBar saveState="saving" />);
    expect(screen.getByText(t('ui.documentEditor.save.saving'))).toBeInTheDocument();
    rerender(<EditorStatusBar saveState="error" onRetry={retry} />);
    await userEvent.click(screen.getByRole('button', { name: t('ui.documentEditor.save.retry') }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it('shows nothing for an untouched document, and its actions at the end', () => {
    render(<EditorStatusBar saveState="idle" actions={<span>{t('ui.richText.format.markdown')}</span>} />);
    expect(screen.queryByText(t('ui.documentEditor.save.saved'))).toBeNull();
    expect(screen.getByText(t('ui.richText.format.markdown'))).toBeInTheDocument();
  });
});
