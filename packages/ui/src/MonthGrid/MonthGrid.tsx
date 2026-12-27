/**
 * MonthGrid — six weeks of day cells with their first events (see MonthGridProps for the behaviour and keyboard).
 *
 * The weeks come from `monthGrid()` (lib/dates.ts, shared with Calendar) on the locale's first day of the week. Each
 * cell is a gridcell holding the day's Pressable (the roving tab stop, named with the date and its event count) and
 * the event chips, which a pointer can open directly (tabIndex -1: the keyboard route is the day, then its Day
 * view). Focus moves like Calendar's: a key sets the focused day, an effect moves DOM focus after the render.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { t } from '../adapters/strings.ts';
import type { IsoDate, MonthGridProps, ScheduleEvent } from '../types.ts';
import { formatCount, pluralForm } from '../lib/count.ts';
import {
  addDays,
  compareDates,
  firstDayOfWeek,
  formatDate,
  formatTime,
  monthGrid,
  startOfMonth,
  startOfWeek,
} from '../lib/dates.ts';
import { eventsOnDay, formatDayLong, todayOf, useNow } from '../lib/schedule.ts';
import { CompositeGridBase, CompositeGridCellBase, CompositeGridRowBase } from '../primitives/GridBase.tsx';
import { Pressable } from '../primitives/Pressable.tsx';
import { ScheduleEventButton } from '../primitives/ScheduleEventButton.tsx';
import styles from './MonthGrid.module.css';

const DAYS_PER_WEEK = 7;
const DEFAULT_MAX_EVENTS = 3;

/** A timed event's start time, on the day it starts (a continuation from the day before shows none). */
function chipTime(event: ScheduleEvent, date: IsoDate): string | null {
  return event.allDay === true || !event.start.startsWith(date) ? null : formatTime(event.start.slice(11, 16));
}

export function MonthGrid({
  label,
  month,
  events,
  renderEventDetails,
  now,
  focusDate,
  onDaySelect,
  maxEventsPerDay = DEFAULT_MAX_EVENTS,
}: MonthGridProps) {
  const today = todayOf(useNow(now));
  const first = startOfMonth(month);
  const weekStart = firstDayOfWeek();
  const weeks = monthGrid(first, weekStart);
  const shown = weeks.flat();
  const fallback = focusDate ?? (startOfMonth(today) === first ? today : first);
  const [focused, setFocused] = useState<IsoDate>(fallback);
  // A new month (or a focus date outside the shown weeks) starts from the fallback day.
  const active = shown.includes(focused) ? focused : fallback;
  const pendingFocus = useRef(false);
  const gridRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pendingFocus.current) return;
    pendingFocus.current = false;
    gridRef.current?.querySelector<HTMLElement>('[data-focused-day]')?.focus();
  });

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
    const forward = rtl ? -1 : 1;
    let next: IsoDate | undefined;
    switch (event.key) {
      case 'ArrowRight':
        next = addDays(active, forward);
        break;
      case 'ArrowLeft':
        next = addDays(active, -forward);
        break;
      case 'ArrowDown':
        next = addDays(active, DAYS_PER_WEEK);
        break;
      case 'ArrowUp':
        next = addDays(active, -DAYS_PER_WEEK);
        break;
      case 'Home':
        next = startOfWeek(active, weekStart);
        break;
      case 'End':
        next = addDays(startOfWeek(active, weekStart), DAYS_PER_WEEK - 1);
        break;
      default:
        return;
    }
    event.preventDefault();
    const firstShown = shown[0] ?? active;
    const lastShown = shown.at(-1) ?? active;
    if (compareDates(next, firstShown) < 0) next = firstShown;
    if (compareDates(next, lastShown) > 0) next = lastShown;
    pendingFocus.current = true;
    setFocused(next);
  };

  const dayName = (date: IsoDate, count: number): string => {
    const base = date === today ? t('ui.schedule.todayNamed', { date: formatDayLong(date) }) : formatDayLong(date);
    return count === 0
      ? base
      : t(`ui.schedule.dayCount.${pluralForm(count)}`, { date: base, count: formatCount(count) });
  };

  return (
    <CompositeGridBase
      ref={gridRef}
      label={label}
      onKeyDown={onKeyDown}
      className={styles['month-grid']}
      data-ui="month-grid"
    >
      <CompositeGridRowBase className={styles['weekdays']}>
        {(weeks[0] ?? []).map((date) => (
          <div
            key={date}
            role="columnheader"
            aria-label={formatDate(date, 'weekdayLong')}
            className={styles['weekday']}
          >
            <span aria-hidden="true">{formatDate(date, 'weekdayNarrow')}</span>
          </div>
        ))}
      </CompositeGridRowBase>
      {weeks.map((week) => (
        <CompositeGridRowBase key={week[0]} className={styles['week']}>
          {week.map((date) => {
            const dayEvents = eventsOnDay(events, date);
            const visible = dayEvents.slice(0, maxEventsPerDay);
            const hiddenCount = dayEvents.length - visible.length;
            const isFocused = date === active;
            return (
              <CompositeGridCellBase
                key={date}
                className={styles['cell']}
                data-outside={startOfMonth(date) === first ? undefined : ''}
                data-today={date === today ? '' : undefined}
              >
                <Pressable
                  data-ui="month-grid-day"
                  appearance="bare"
                  inset
                  className={styles['day']}
                  tabIndex={isFocused ? 0 : -1}
                  data-focused-day={isFocused ? '' : undefined}
                  aria-current={date === today ? 'date' : undefined}
                  aria-label={dayName(date, dayEvents.length)}
                  onFocus={() => {
                    if (!isFocused) setFocused(date);
                  }}
                  onClick={() => {
                    setFocused(date);
                    onDaySelect?.(date);
                  }}
                >
                  {formatDate(date, 'day')}
                </Pressable>
                {visible.length === 0 ? null : (
                  <ul className={styles['events']} aria-hidden={renderEventDetails === undefined ? 'true' : undefined}>
                    {visible.map((event) => {
                      const time = chipTime(event, date);
                      return (
                        <li key={event.id} className={styles['event']}>
                          <ScheduleEventButton
                            event={event}
                            renderDetails={renderEventDetails}
                            shape="chip"
                            data-ui="month-grid-event"
                            tabIndex={-1}
                            continuesBefore={event.allDay === true && compareDates(event.start, date) < 0}
                            continuesAfter={event.allDay === true && compareDates(addDays(date, 1), event.end) < 0}
                          >
                            {time === null ? null : <span className={styles['time']}>{time}</span>}
                            <span className={styles['title']}>{event.title}</span>
                          </ScheduleEventButton>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {dayEvents.length === 0 ? null : (
                  <span className={styles['dots']} aria-hidden="true">
                    {visible.map((event) => (
                      <span key={event.id} className={styles['dot']} data-tone={event.tone ?? 'neutral'} />
                    ))}
                  </span>
                )}
                {hiddenCount > 0 ? (
                  <span className={styles['more']} aria-hidden="true">
                    {t('ui.schedule.more', { count: formatCount(hiddenCount) })}
                  </span>
                ) : null}
              </CompositeGridCellBase>
            );
          })}
        </CompositeGridRowBase>
      ))}
    </CompositeGridBase>
  );
}
