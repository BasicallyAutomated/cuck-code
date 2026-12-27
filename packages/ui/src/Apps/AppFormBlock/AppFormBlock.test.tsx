import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { AppActionResult } from '../../types.ts';
import { TestApp } from '../../../../../tests/unit/ui/apps-fixtures.tsx';

afterEach(cleanup);

const FORM = {
  id: 'f',
  type: 'form',
  collection: 'tasks',
  fields: ['title', 'hours', 'done', 'kind'],
  submitLabel: 'Add task',
  title: 'New task',
} as const;

describe('AppFormBlock', () => {
  it('asks for the required fields on submit, in the field and the summary, and adds nothing', async () => {
    const onAddRecord = vi.fn<() => Promise<AppActionResult>>();
    render(<TestApp blocks={[FORM]} onAddRecord={onAddRecord} />);
    await userEvent.click(screen.getByRole('button', { name: 'Add task' }));
    const message = t('ui.apps.form.required', { field: 'Title' });
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveAccessibleDescription(message);
    expect(screen.getByRole('link', { name: message })).toBeVisible();
    expect(onAddRecord).not.toHaveBeenCalled();
  });

  it('adds a record with what was filled in (blank fields left out), then starts fresh', async () => {
    const onAddRecord = vi.fn((_collection: string, _values: unknown) =>
      Promise.resolve<AppActionResult>({ ok: true }),
    );
    render(<TestApp blocks={[FORM]} onAddRecord={onAddRecord} />);
    expect(screen.getByRole('heading', { name: 'New task' })).toBeVisible();
    await userEvent.type(screen.getByRole('textbox', { name: 'Title' }), 'Write docs');
    await userEvent.type(screen.getByRole('textbox', { name: 'Hours' }), '4');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Done' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add task' }));
    await waitFor(() => {
      expect(onAddRecord).toHaveBeenCalledWith('tasks', { title: 'Write docs', hours: 4, done: true });
    });
    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('');
    });
  });

  it('shows a refusal above the fields and keeps what was typed', async () => {
    const refused = t('errors.code.quota_exceeded');
    const onAddRecord = vi.fn(() => Promise.resolve<AppActionResult>({ ok: false, message: refused }));
    render(<TestApp blocks={[FORM]} onAddRecord={onAddRecord} />);
    await userEvent.type(screen.getByRole('textbox', { name: 'Title' }), 'One more');
    await userEvent.click(screen.getByRole('button', { name: 'Add task' }));
    expect(await screen.findByText(refused)).toBeVisible();
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('One more');
  });

  it('is disabled in a read-only app', () => {
    render(<TestApp blocks={[FORM]} />);
    expect(screen.getByRole('button', { name: 'Add task' })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: 'Title' })).toBeDisabled();
  });
});
