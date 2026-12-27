import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { EditingBar } from './EditingBar.tsx';

afterEach(cleanup);

describe('EditingBar', () => {
  it('says a message is being edited and what Send does, and cancels by keyboard', async () => {
    const onCancel = vi.fn();
    render(
      <EditingBar
        title={t('code.agent.editing.title')}
        description={t('code.agent.editing.description')}
        cancelLabel={t('code.agent.editing.cancel')}
        onCancel={onCancel}
      />,
    );
    expect(screen.getByText(t('code.agent.editing.title'))).toBeInTheDocument();
    expect(screen.getByText(t('code.agent.editing.description'))).toBeInTheDocument();
    // The edit mark is decorative: the only control is Cancel.
    expect(screen.getAllByRole('button')).toHaveLength(1);
    await userEvent.tab();
    expect(screen.getByRole('button', { name: t('code.agent.editing.cancel') })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(onCancel).toHaveBeenCalledOnce();
  });
});
