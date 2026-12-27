import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { ScheduleEvent } from '../types.ts';
import { MonthGrid } from './MonthGrid.tsx';

afterEach(cleanup);

const label = t('gallery.schedule.labels.month');
const EVENTS: readonly ScheduleEvent[] = [
  { id: 'a', title: 'Standup', start: '2026-10-14T09:30', end: '2026-10-14T09:45' },
  { id: 'b', title: 'Lunch', start: '2026-10-14T12:30', end: '2026-10-14T13:30' },
  { id: 'c', title: 'Planning', start: '2026-10-14T15:00', end: '2026-10-14T17:00' },
  { id: 'd', title: 'Offsite', start: '2026-10-16', end: '2026-10-18', allDay: true },
];

describe('MonthGrid', () => {
  it('shows six weeks from the locale’s week start; a day says its date and how many events it has', () => {
    render(<MonthGrid label={label} month="2026-10-01" events={EVENTS} now="2026-10-14T10:00" maxEventsPerDay={2} />);
    const grid = screen.getByRole('grid', { name: label });
    expect(within(grid).getAllByRole('columnheader')[0]).toHaveAccessibleName('Sunday');
    expect(within(grid).getAllByRole('gridcell')).toHaveLength(42);
    const today = within(grid).getByRole('button', { name: /^Wednesday, October 14, today, 3 events$/u });
    expect(today).toHaveAttribute('aria-current', 'date');
    // The tab stop starts on today.
    expect(today.tabIndex).toBe(0);
    expect(within(grid).getByRole('button', { name: /^Saturday, October 17, 1 event$/u })).toBeInTheDocument();
    expect(screen.getByText(t('ui.schedule.more', { count: 1 }))).toBeInTheDocument();
  });

  it('moves by day and week with the arrows and picks a day with Enter', async () => {
    const user = userEvent.setup();
    const onDaySelect = vi.fn();
    render(
      <MonthGrid label={label} month="2026-10-14" events={EVENTS} now="2026-10-14T10:00" onDaySelect={onDaySelect} />,
    );
    screen.getByRole('button', { name: /^Wednesday, October 14/u }).focus();
    await user.keyboard('{ArrowDown}{ArrowLeft}');
    expect(document.activeElement).toHaveAccessibleName(/^Tuesday, October 20/u);
    await user.keyboard('{End}');
    expect(document.activeElement).toHaveAccessibleName(/^Saturday, October 24/u);
    await user.keyboard('{Enter}');
    expect(onDaySelect).toHaveBeenCalledWith('2026-10-24');
  });
});
