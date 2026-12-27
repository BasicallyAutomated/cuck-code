import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { settleConfirm } from '../../ConfirmDialog/store.ts';
import type { AppActionResult } from '../../types.ts';
import { TestApp } from '../../../../../tests/unit/ui/apps-fixtures.tsx';

afterEach(() => {
  settleConfirm(false);
  cleanup();
});

const TABLE = {
  id: 't',
  type: 'table',
  title: 'All tasks',
  collection: 'tasks',
  columns: ['title', 'hours', 'done'],
  allowDelete: true,
} as const;

describe('AppTableBlock', () => {
  it("a table named by its title, one column per listed field, a record's values per row", () => {
    render(<TestApp blocks={[TABLE]} onDeleteRecord={vi.fn()} />);
    const table = screen.getByRole('table', { name: 'All tasks' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual(expect.arrayContaining([expect.stringContaining('Title'), expect.stringContaining('Hours')]));
    expect(within(table).getByRole('rowheader', { name: 'Fix login' })).toBeVisible();
    expect(within(table).getAllByText(t('ui.apps.values.yes'))).toHaveLength(1);
  });

  it('asks before deleting a row, then deletes it through the runtime', async () => {
    const onDeleteRecord = vi.fn(() => Promise.resolve<AppActionResult>({ ok: true }));
    render(<TestApp blocks={[TABLE]} onDeleteRecord={onDeleteRecord} />);
    await userEvent.click(
      screen.getByRole('button', { name: t('ui.apps.records.deleteNamed', { name: 'Dark mode' }) }),
    );
    const dialog = await screen.findByRole('alertdialog', {
      name: t('ui.apps.records.deleteTitle', { name: 'Dark mode' }),
    });
    await userEvent.click(within(dialog).getByRole('button', { name: t('ui.apps.records.delete') }));
    await waitFor(() => {
      expect(onDeleteRecord).toHaveBeenCalledWith('tasks', 'r2');
    });
  });

  it('has no Delete when the block or the app does not allow it', () => {
    const { rerender } = render(<TestApp blocks={[{ ...TABLE, allowDelete: false }]} onDeleteRecord={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /Delete/ })).toBeNull();
    rerender(<TestApp blocks={[TABLE]} />);
    expect(screen.queryByRole('button', { name: /Delete/ })).toBeNull();
  });

  it('shows the loading, error (with Retry) and empty states', async () => {
    const retry = vi.fn();
    const { rerender } = render(<TestApp blocks={[TABLE]} records={{ tasks: { status: 'loading' } }} />);
    expect(screen.getByRole('region', { name: t('ui.apps.records.region', { name: 'All tasks' }) })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    rerender(
      <TestApp
        blocks={[TABLE]}
        records={{
          tasks: { status: 'error', error: { code: 'network', message: 'x', retryable: true, requestId: 'r' }, retry },
        }}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: t('errors.retry') }));
    expect(retry).toHaveBeenCalled();
    rerender(<TestApp blocks={[TABLE]} records={{ tasks: { status: 'success', data: [] } }} />);
    expect(screen.getByText(t('ui.apps.records.empty'))).toBeVisible();
  });
});
