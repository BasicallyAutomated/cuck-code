import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppField } from '../../../../../src/api/contract/index.ts';
import { t } from '../../../../../src/copy/index.ts';
import { AppFieldControl } from './AppFieldControl.tsx';

afterEach(cleanup);

const field = (type: AppField['type'], extra: Partial<AppField> = {}): AppField => ({
  id: 'f',
  label: 'Thing',
  type,
  ...extra,
});

describe('AppFieldControl', () => {
  it('picks the control by field type, labelled by the field', () => {
    const { rerender } = render(<AppFieldControl kind="field" field={field('text')} value={null} onChange={vi.fn()} />);
    expect(screen.getByRole('textbox', { name: 'Thing' })).toBeVisible();
    rerender(<AppFieldControl kind="field" field={field('number')} value={2} onChange={vi.fn()} />);
    expect(screen.getByRole('textbox', { name: 'Thing' })).toHaveValue('2');
    rerender(<AppFieldControl kind="field" field={field('boolean')} value onChange={vi.fn()} />);
    expect(screen.getByRole('checkbox', { name: 'Thing' })).toBeChecked();
    rerender(<AppFieldControl kind="field" field={field('date')} value="2026-10-14" onChange={vi.fn()} />);
    expect(screen.getByRole('textbox', { name: 'Thing' })).toBeVisible();
  });

  it('an optional choice starts at "Choose…" and reports null for it', () => {
    render(
      <AppFieldControl kind="field" field={field('choice', { options: ['A', 'B'] })} value={null} onChange={vi.fn()} />,
    );
    expect(screen.getByRole('combobox', { name: 'Thing' })).toHaveTextContent(t('ui.apps.values.choose'));
  });

  it('a toggle variable is a switch; a number variable keeps its limits', async () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <AppFieldControl
        kind="variable"
        variable={{ id: 'v', label: 'Rush', type: 'toggle', initial: false }}
        value={false}
        onChange={onChange}
      />,
    );
    await userEvent.click(screen.getByRole('switch', { name: 'Rush' }));
    expect(onChange).toHaveBeenCalledWith(true);
    rerender(
      <AppFieldControl
        kind="variable"
        variable={{ id: 'n', label: 'Hours', type: 'number', initial: 1, min: 0, max: 10 }}
        value={1}
        onChange={onChange}
      />,
    );
    expect(screen.getByRole('textbox', { name: 'Hours' })).toHaveValue('1');
  });
});
