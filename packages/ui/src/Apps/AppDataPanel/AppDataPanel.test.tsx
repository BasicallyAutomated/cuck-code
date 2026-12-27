import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BlockAppDocument } from '../../../../../src/api/contract/index.ts';
import { t } from '../../../../../src/copy/index.ts';
import { TASKS } from '../../../../../tests/unit/ui/apps-fixtures.tsx';
import { AppDataPanel } from './AppDataPanel.tsx';

afterEach(cleanup);

const last = (onChange: ReturnType<typeof vi.fn>): BlockAppDocument =>
  onChange.mock.calls.at(-1)?.[0] as BlockAppDocument;

describe('AppDataPanel', () => {
  it('adds a collection with one text field, and a field to a collection', async () => {
    const onChange = vi.fn();
    render(<AppDataPanel document={TASKS} onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: t('ui.apps.dataPanel.addCollection') }));
    expect(last(onChange).collections?.[1]).toMatchObject({
      id: 'collection-2',
      fields: [{ id: 'field-1', type: 'text' }],
    });
    await userEvent.click(screen.getByRole('button', { name: t('ui.apps.dataPanel.addField') }));
    expect(last(onChange).collections?.[0]?.fields.at(-1)).toMatchObject({ id: 'field-6', type: 'text' });
  });

  it('renames without changing ids, and retypes a field', async () => {
    const onChange = vi.fn();
    render(<AppDataPanel document={TASKS} onChange={onChange} />);
    await userEvent.type(screen.getByRole('textbox', { name: t('ui.apps.dataPanel.collectionName') }), '!');
    expect(last(onChange).collections?.[0]).toMatchObject({ id: 'tasks', label: 'Tasks!' });
  });

  it('adds and removes inputs', async () => {
    const onChange = vi.fn();
    render(<AppDataPanel document={TASKS} onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: t('ui.apps.dataPanel.addVariable') }));
    expect(last(onChange).variables?.at(-1)).toMatchObject({ id: 'input-4', type: 'number', initial: 0 });
    await userEvent.click(
      screen.getByRole('button', { name: t('ui.apps.dataPanel.removeVariable', { name: 'Rush' }) }),
    );
    expect(last(onChange).variables?.map((variable) => variable.id)).toEqual(['rate', 'size']);
  });
});
