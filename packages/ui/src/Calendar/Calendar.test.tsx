import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { DateRange, IsoDate } from '../types.ts';
import { formatDate } from '../lib/dates.ts';
import { Calendar } from './Calendar.tsx';

afterEach(cleanup);

const label = t('gallery.inputs.calendar');
const TODAY: IsoDate = '2026-10-14';
const day = (date: IsoDate): HTMLElement =>
  screen.getByRole('button', { name: new RegExp(`^${formatDate(date, 'full')}`) });

function Single({
  initial = null,
  onChange = vi.fn(),
  min,
  isDateDisabled,
}: {
  readonly initial?: IsoDate | null;
  readonly onChange?: (date: IsoDate) => void;
  readonly min?: IsoDate;
  readonly isDateDisabled?: (date: IsoDate) => boolean;
}) {
  const [value, setValue] = useState(initial);
  return (
    <Calendar
      label={label}
      today={TODAY}
      value={value}
      {...(min === undefined ? {} : { min })}
      {...(isDateDisabled === undefined ? {} : { isDateDisabled })}
      onChange={(date) => {
        setValue(date);
        onChange(date);
      }}
    />
  );
}

describe('Calendar', () => {
  it('is a grid named by its label and month, starting on the locale’s first day, with today marked', () => {
    render(<Single />);
    const grid = screen.getByRole('grid', { name: `${label} October 2026` });
    const headers = within(grid).getAllByRole('columnheader');
    expect(headers).toHaveLength(7);
    // en → US → weeks start on Sunday.
    expect(headers[0]).toHaveAttribute('abbr', 'Sunday');
    expect(day(TODAY)).toHaveAccessibleName(t('ui.calendar.todayHint', { date: formatDate(TODAY, 'full') }));
    // One tab stop: the focused day (today, with nothing chosen).
    expect(
      within(grid)
        .getAllByRole('button')
        .filter((button) => button.tabIndex === 0),
    ).toEqual([day(TODAY)]);
  });

  it('moves by day, week, week edge, month and year with the APG keys, turning the page', async () => {
    const user = userEvent.setup();
    render(<Single />);
    await user.click(day(TODAY));
    await user.keyboard('{ArrowRight}');
    expect(day('2026-10-15')).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(day('2026-10-22')).toHaveFocus();
    await user.keyboard('{Home}');
    expect(day('2026-10-18')).toHaveFocus();
    await user.keyboard('{End}');
    expect(day('2026-10-24')).toHaveFocus();
    await user.keyboard('{PageDown}');
    expect(day('2026-11-24')).toHaveFocus();
    expect(screen.getByText('November 2026')).toBeInTheDocument();
    await user.keyboard('{Shift>}{PageUp}{/Shift}');
    expect(day('2025-11-24')).toHaveFocus();
    await user.keyboard('{ArrowUp}{ArrowUp}{ArrowUp}{ArrowUp}');
    expect(day('2025-10-27')).toHaveFocus();
  });

  it('Enter or a click picks a day; the chosen day’s cell is selected', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Single onChange={onChange} />);
    await user.click(day('2026-10-20'));
    expect(onChange).toHaveBeenLastCalledWith('2026-10-20');
    expect(day('2026-10-20').closest('td')).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowRight}{Enter}');
    expect(onChange).toHaveBeenLastCalledWith('2026-10-21');
  });

  it('unavailable days stay focusable but cannot be picked; min stops the previous-month button', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const weekend = (date: IsoDate): boolean => ['2026-10-17', '2026-10-18'].includes(date);
    render(<Single onChange={onChange} min={TODAY} isDateDisabled={weekend} />);
    const saturday = day('2026-10-17');
    expect(saturday).toHaveAccessibleName(t('ui.calendar.unavailable', { date: formatDate('2026-10-17', 'full') }));
    expect(saturday).toHaveAttribute('aria-disabled', 'true');
    await user.click(saturday);
    expect(onChange).not.toHaveBeenCalled();
    expect(day('2026-10-13')).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: t('ui.calendar.previousMonth') })).toBeDisabled();
  });

  it('the previous/next buttons turn the month and the heading announces it', async () => {
    const user = userEvent.setup();
    render(<Single initial="2026-10-14" />);
    await user.click(screen.getByRole('button', { name: t('ui.calendar.nextMonth') }));
    const heading = screen.getByText('November 2026');
    expect(heading).toHaveAttribute('aria-live', 'polite');
  });

  it('range mode: the first pick starts, the second ends (in either order)', async () => {
    const user = userEvent.setup();
    const ranges: DateRange[] = [];
    function Range() {
      const [value, setValue] = useState<DateRange>({ start: null, end: null });
      return (
        <Calendar
          mode="range"
          label={label}
          today={TODAY}
          value={value}
          onChange={(next) => {
            ranges.push(next);
            setValue(next);
          }}
        />
      );
    }
    render(<Range />);
    await user.click(day('2026-10-20'));
    await user.click(day('2026-10-16'));
    expect(ranges).toEqual([
      { start: '2026-10-20', end: null },
      { start: '2026-10-16', end: '2026-10-20' },
    ]);
    expect(day('2026-10-16')).toHaveAccessibleName(
      t('ui.calendar.rangeStart', { date: formatDate('2026-10-16', 'full') }),
    );
    expect(day('2026-10-20').closest('td')).toHaveAttribute('aria-selected', 'true');
    expect(day('2026-10-18').closest('td')).toHaveAttribute('aria-selected', 'false');
  });
});
