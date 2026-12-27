import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { ScheduleEvent } from '../types.ts';
import { TimeGrid } from './TimeGrid.tsx';

afterEach(cleanup);

const label = t('gallery.schedule.labels.week');
const DAYS = ['2026-10-12', '2026-10-13', '2026-10-14'];
const EVENTS: readonly ScheduleEvent[] = [
  { id: 'sync', title: 'Product sync', start: '2026-10-12T14:00', end: '2026-10-12T15:00', tone: 'accent' },
  { id: 'call', title: 'Customer call', start: '2026-10-12T14:30', end: '2026-10-12T15:30' },
  { id: 'release', title: 'Release day', start: '2026-10-14', end: '2026-10-15', allDay: true },
];

describe('TimeGrid', () => {
  it('lists each day’s events and the all-day lane, each event named with its time range', () => {
    render(
      <TimeGrid label={label} days={DAYS} events={EVENTS} now="2026-10-14T10:20" renderEventDetails={() => null} />,
    );
    const monday = screen.getByRole('list', { name: /^Events on Monday, October 12/u });
    expect(within(monday).getAllByRole('listitem')).toHaveLength(2);
    expect(within(monday).getByRole('button', { name: /^Product sync, Monday, October 12, 2:00\s–\s3:00\sPM$/u }));
    const lane = screen.getByRole('list', { name: t('ui.schedule.allDayEvents') });
    expect(within(lane).getByRole('button', { name: /^Release day, all day, Wednesday, October 14$/u }));
    // Read-only: no slot grid.
    expect(screen.queryByRole('grid')).not.toBeInTheDocument();
  });

  it('with onSlotSelect, the slots are a grid with one tab stop that arrows move and Enter picks', async () => {
    const user = userEvent.setup();
    const onSlotSelect = vi.fn();
    render(
      <TimeGrid
        label={label}
        days={DAYS}
        events={EVENTS}
        now="2026-10-13T10:20"
        scrollToHour={9}
        onSlotSelect={onSlotSelect}
        slotHint={t('gallery.schedule.slotHint')}
      />,
    );
    const grid = screen.getByRole('grid', { name: label });
    const stops = within(grid)
      .getAllByRole('button')
      .filter((button) => button.tabIndex === 0);
    // Today's column, at the first hour shown.
    expect(stops).toHaveLength(1);
    expect(stops[0]).toHaveAccessibleName(/^Tuesday, October 13, 9:00\s–\s10:00\sAM$/u);
    expect(stops[0]).toHaveAccessibleDescription(t('gallery.schedule.slotHint'));
    stops[0]?.focus();
    await user.keyboard('{ArrowDown}{ArrowRight}');
    expect(document.activeElement).toHaveAccessibleName(/^Wednesday, October 14, 10:00\s–\s11:00\sAM$/u);
    await user.keyboard('{Home}');
    expect(document.activeElement).toHaveAccessibleName(/^Monday, October 12, 10:00/u);
    await user.keyboard('{Enter}');
    expect(onSlotSelect).toHaveBeenCalledWith({ start: '2026-10-12T10:00', end: '2026-10-12T11:00' });
  });

  it('opens an event’s details in a popover titled by the event', async () => {
    const user = userEvent.setup();
    render(
      <TimeGrid
        label={label}
        days={DAYS}
        events={EVENTS}
        now="2026-10-14T10:20"
        renderEventDetails={(event) => <span>{`Details of ${event.title}`}</span>}
      />,
    );
    await user.click(screen.getByRole('button', { name: /^Customer call,/u }));
    const popup = await screen.findByRole('dialog', { name: 'Customer call' });
    expect(within(popup).getByText('Details of Customer call')).toBeInTheDocument();
  });
});
