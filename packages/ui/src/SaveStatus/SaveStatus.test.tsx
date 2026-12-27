import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { SaveStatus } from './SaveStatus.tsx';

afterEach(cleanup);

describe('SaveStatus', () => {
  it('draws nothing while idle, and each state in words', () => {
    const { container, rerender } = render(<SaveStatus state="idle" />);
    expect(container).toBeEmptyDOMElement();
    rerender(<SaveStatus state="unsaved" />);
    expect(screen.getByText(t('ui.documentEditor.save.unsaved'))).toBeInTheDocument();
    rerender(<SaveStatus state="saving" />);
    expect(screen.getByText(t('ui.documentEditor.save.saving'))).toBeInTheDocument();
    rerender(<SaveStatus state="saved" />);
    expect(screen.getByText(t('ui.documentEditor.save.saved'))).toBeInTheDocument();
    rerender(<SaveStatus state="offline" />);
    expect(screen.getByText(t('ui.documentEditor.save.offline'))).toBeInTheDocument();
  });

  it('offers Retry after a failure only when it can retry', async () => {
    const onRetry = vi.fn();
    const { rerender } = render(<SaveStatus state="error" />);
    expect(screen.getByText(t('ui.documentEditor.save.failed'))).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    rerender(<SaveStatus state="error" onRetry={onRetry} />);
    await userEvent.click(screen.getByRole('button', { name: t('ui.documentEditor.save.retry') }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
