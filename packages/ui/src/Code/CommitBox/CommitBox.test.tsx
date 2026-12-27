import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { CommitBox } from './CommitBox.tsx';

afterEach(cleanup);

const commitButton = () => screen.getByRole('button', { name: t('ui.codeWorkspace.commit.submit') });
const field = () => screen.getByRole('textbox', { name: t('ui.codeWorkspace.commit.label') });

describe('CommitBox', () => {
  it('commits with the button and with Mod+Enter, says how many files go in, and that hooks are skipped', () => {
    const onCommit = vi.fn();
    render(<CommitBox value="Fix add" onChange={vi.fn()} onCommit={onCommit} fileCount={2} />);
    expect(screen.getByText(t('ui.codeWorkspace.commit.files.other', { count: '2' }))).toBeInTheDocument();
    expect(screen.getByText(t('ui.codeWorkspace.commit.hooksSkipped'))).toBeInTheDocument();
    fireEvent.click(commitButton());
    fireEvent.keyDown(field(), { key: 'Enter', ctrlKey: true });
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(onCommit).toHaveBeenCalledTimes(2);
  });

  it('cannot commit without changes or without a message, and says why', () => {
    const onCommit = vi.fn();
    const { rerender } = render(<CommitBox value="Fix" onChange={vi.fn()} onCommit={onCommit} fileCount={0} />);
    expect(commitButton()).toBeDisabled();
    expect(screen.getByText(t('ui.codeWorkspace.commit.nothing'))).toBeInTheDocument();
    rerender(<CommitBox value=" " onChange={vi.fn()} onCommit={onCommit} fileCount={1} />);
    expect(commitButton()).toBeDisabled();
    expect(screen.getByText(t('ui.codeWorkspace.commit.needsMessage'))).toBeInTheDocument();
    fireEvent.keyDown(field(), { key: 'Enter', metaKey: true });
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('says the hooks run when the project runs them, and shows a failure on the field', () => {
    render(
      <CommitBox
        value="Fix"
        onChange={vi.fn()}
        onCommit={vi.fn()}
        fileCount={1}
        runsHooks
        error={t('gallery.codingWorkspace.commitBox.error')}
      />,
    );
    expect(screen.getByText(t('ui.codeWorkspace.commit.hooksRun'))).toBeInTheDocument();
    expect(field().getAttribute('aria-describedby')).not.toBeNull();
    expect(screen.getByText(t('gallery.codingWorkspace.commitBox.error'))).toBeInTheDocument();
  });
});
