import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { ScheduleEvent } from '../types.ts';
import { AgendaList } from './AgendaList.tsx';

afterEach(cleanup);

const label = t('gallery.schedule.labels.agenda');
const DAYS = ['2026-10-13', '2026-10-14', '2026-10-15', '2026-10-16'];
const EVENTS: readonly ScheduleEvent[] = [
  { id: 'a', title: 'Standup', start: '2026-10-14T09:30', end: '2026-10-14T09:45', detail: 'Huddle room' },
  { id: 'b', title: 'Offsite', start: '2026-10-15', end: '2026-10-17', allDay: true },
];

describe('AgendaList', () => {
  it('groups events under a heading per day, leaves out empty days and lists a multi-day event on each day', () => {
    render(
      <AgendaList label={label} days={DAYS} events={EVENTS} now="2026-10-14T08:00" renderEventDetails={() => null} />,
    );
    const list = screen.getByRole('list', { name: label });
    const headings = within(list).getAllByRole('heading', { level: 2 });
    expect(headings.map((heading) => heading.textContent)).toEqual([
      `Wednesday, October 14${t('ui.schedule.today')}`,
      'Thursday, October 15',
      'Friday, October 16',
    ]);
    const wednesday = screen.getByRole('list', { name: /^Wednesday, October 14/u });
    expect(
      within(wednesday).getByRole('button', {
        name: /^Standup, Wednesday, October 14, 9:30\s–\s9:45\sAM, Huddle room$/u,
      }),
    );
    expect(screen.getAllByRole('button', { name: /^Offsite, all day/u })).toHaveLength(2);
  });
});
