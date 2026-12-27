import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { DateRange } from '../types.ts';
import { formatDate } from '../lib/dates.ts';
import { DateRangePicker } from './DateRangePicker.tsx';

afterEach(cleanup);

const label = t('gallery.inputs.range.label');

function Controlled({
  initial,
  onChange,
}: {
  readonly initial: DateRange;
  readonly onChange: (range: DateRange) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <DateRangePicker
      label={label}
      today="2026-10-14"
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
}

describe('DateRangePicker', () => {
  it('is a labelled group of a start and an end field that take typing', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Controlled initial={{ start: null, end: null }} onChange={onChange} />);
    expect(screen.getByRole('group', { name: label })).toBeInTheDocument();
    const start = screen.getByRole('textbox', { name: t('ui.dateRangePicker.start') });
    const end = screen.getByRole('textbox', { name: t('ui.dateRangePicker.end') });
    await user.type(start, '10/1/2026');
    await user.type(end, '10/31/2026');
    await user.tab();
    expect(onChange).toHaveBeenLastCalledWith({ start: '2026-10-01', end: '2026-10-31' });
    expect(end).toHaveValue('Oct 31, 2026');
  });

  it('flags an end before the start', () => {
    render(<Controlled initial={{ start: '2026-10-20', end: '2026-10-10' }} onChange={vi.fn()} />);
    expect(screen.getByRole('textbox', { name: t('ui.dateRangePicker.end') })).toHaveAccessibleDescription(
      t('ui.dateRangePicker.endBeforeStart'),
    );
  });

  it('the calendar picks both ends, then closes', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Controlled initial={{ start: null, end: null }} onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: t('ui.dateRangePicker.choose') }));
    await screen.findByRole('dialog', { name: label });
    await user.click(screen.getByRole('button', { name: new RegExp(`^${formatDate('2026-10-12', 'full')}`) }));
    await user.click(screen.getByRole('button', { name: new RegExp(`^${formatDate('2026-10-16', 'full')}`) }));
    expect(onChange).toHaveBeenLastCalledWith({ start: '2026-10-12', end: '2026-10-16' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('textbox', { name: t('ui.dateRangePicker.start') })).toHaveValue('Oct 12, 2026');
  });
});
