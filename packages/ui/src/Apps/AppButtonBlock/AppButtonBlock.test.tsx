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

const ok = (): Promise<AppActionResult> => Promise.resolve({ ok: true });

describe('AppButtonBlock', () => {
  it("adds a record from its expressions (a boolean field takes 'not zero')", async () => {
    const onAddRecord = vi.fn((_collection: string, _values: unknown) => ok());
    render(
      <TestApp
        onAddRecord={onAddRecord}
        blocks={[
          {
            id: 'b',
            type: 'button',
            label: 'Log',
            action: {
              kind: 'addRecord',
              collection: 'tasks',
              values: [
                { field: 'hours', expression: 'rate / 10' },
                { field: 'done', expression: '1' },
              ],
            },
          },
        ]}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Log' }));
    await waitFor(() => {
      expect(onAddRecord).toHaveBeenCalledWith('tasks', { hours: 5, done: true });
    });
  });

  it('asks before clearing a collection', async () => {
    const onClearCollection = vi.fn(() => ok());
    render(
      <TestApp
        onClearCollection={onClearCollection}
        blocks={[
          {
            id: 'b',
            type: 'button',
            label: 'Clear',
            tone: 'danger',
            action: { kind: 'clearCollection', collection: 'tasks' },
          },
        ]}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Clear' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: t('ui.apps.button.clearTitle', { collection: 'Tasks' }),
    });
    await userEvent.click(within(dialog).getByRole('button', { name: t('ui.apps.button.clearConfirm') }));
    await waitFor(() => {
      expect(onClearCollection).toHaveBeenCalledWith('tasks');
    });
  });

  it('sets a variable and resets the variables', async () => {
    render(
      <TestApp
        blocks={[
          { id: 'rate', type: 'input', variable: 'rate' },
          {
            id: 'double',
            type: 'button',
            label: 'Double',
            action: { kind: 'setVariable', variable: 'rate', expression: 'rate * 2' },
          },
          { id: 'reset', type: 'button', label: 'Reset', action: { kind: 'resetVariables' } },
        ]}
      />,
    );
    const rate = screen.getByRole('textbox', { name: 'Rate' });
    await userEvent.click(screen.getByRole('button', { name: 'Double' }));
    expect(rate).toHaveValue('100');
    await userEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(rate).toHaveValue('50');
  });

  it('shows a refusal under the button, and is disabled when the app cannot run its action', async () => {
    const message = t('errors.code.quota_exceeded');
    const block = {
      id: 'b',
      type: 'button',
      label: 'Log',
      action: { kind: 'addRecord', collection: 'tasks', values: [{ field: 'hours', expression: '1' }] },
    } as const;
    const { rerender } = render(
      <TestApp blocks={[block]} onAddRecord={() => Promise.resolve({ ok: false, message })} />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Log' }));
    expect(await screen.findByText(message)).toBeVisible();
    rerender(<TestApp blocks={[block]} />);
    expect(screen.getByRole('button', { name: 'Log' })).toBeDisabled();
  });
});
