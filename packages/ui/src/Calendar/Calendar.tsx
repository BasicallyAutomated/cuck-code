/**
 * Calendar — a month grid on the WAI-ARIA date picker dialog's grid model: a `<table role="grid">` whose cells hold
 * one Pressable per day with a roving tab stop (only the focused day is tabbable). Keys: arrows by day/week
 * (mirrored in right-to-left text), Home/End to the week's first/last day, Page Up/Down by month, Shift+Page
 * Up/Down by year; Enter or Space picks. Moving past the shown month turns the page. The month heading is a polite
 * live region, so the previous/next buttons announce where they went.
 *
 * Each day's name is its full date in the catalog's locale, plus "today", "unavailable" or the range end it is;
 * the chosen day(s) are `aria-selected` on the cell. Unavailable days (outside `min`/`max`, or `isDateDisabled`)
 * stay focusable so the keyboard can pass over them (`aria-disabled`), and cannot be picked. The week starts on
 * the locale's first day (Intl.Locale week info, see lib/dates.ts).
 *
 * The day palette (chosen, in range, today, unavailable) lives in Calendar.module.css: a calendar day is the only
 * control with these states, so it is kept here rather than in the shared Pressable sheet.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { t } from '../adapters/strings.ts';
import type { CalendarProps, DateRange, IsoDate } from '../types.ts';
import { IconButton } from '../IconButton/IconButton.tsx';
import { cx } from '../lib/cx.ts';
import {
  addDays,
  addMonths,
  clampDate,
  compareDates,
  dayOfWeek,
  firstDayOfWeek,
  formatDate,
  monthGrid,
  startOfMonth,
  startOfWeek,
  todayIso,
} from '../lib/dates.ts';
import { GridBase } from '../primitives/GridBase.tsx';
import { Pressable } from '../primitives/Pressable.tsx';
import hidden from '../primitives/visually-hidden.module.css';
import styles from './Calendar.module.css';

const DAYS_PER_WEEK = 7;
const MONTHS_PER_YEAR = 12;

/** Where a key moves the focused day, or undefined when the key is not the grid's. */
function moveFor(event: KeyboardEvent, date: IsoDate, weekStart: number, rtl: boolean): IsoDate | undefined {
  const forward = rtl ? -1 : 1;
  switch (event.key) {
    case 'ArrowRight':
      return addDays(date, forward);
    case 'ArrowLeft':
      return addDays(date, -forward);
    case 'ArrowDown':
      return addDays(date, DAYS_PER_WEEK);
    case 'ArrowUp':
      return addDays(date, -DAYS_PER_WEEK);
    case 'Home':
      return startOfWeek(date, weekStart);
    case 'End':
      return addDays(startOfWeek(date, weekStart), DAYS_PER_WEEK - 1);
    case 'PageUp':
      return addMonths(date, event.shiftKey ? -MONTHS_PER_YEAR : -1);
    case 'PageDown':
      return addMonths(date, event.shiftKey ? MONTHS_PER_YEAR : 1);
    default:
      return undefined;
  }
}

const inRange = (date: IsoDate, range: DateRange): boolean =>
  range.start !== null &&
  range.end !== null &&
  compareDates(date, range.start) > 0 &&
  compareDates(date, range.end) < 0;

/** The date is this end of a range of two or more days (a one-day range draws no band). */
const isBandEnd = (range: DateRange, end: 'start' | 'end', date: IsoDate): boolean =>
  range[end] === date && range.start !== null && range.end !== null && range.start !== range.end;

export function Calendar(props: CalendarProps) {
  const { label, min, max, isDateDisabled, defaultMonth } = props;
  const today = props.today ?? todayIso();
  const range = props.mode === 'range' ? props.value : undefined;
  const single = props.mode === 'range' ? null : props.value;
  const anchor = range === undefined ? single : (range.start ?? range.end);
  const [focused, setFocused] = useState<IsoDate>(() => clampDate(anchor ?? defaultMonth ?? today, min, max));
  // Set when the keyboard moved the focused day: the effect then moves DOM focus to it (after the page turned).
  const pendingFocus = useRef(false);
  const gridRef = useRef<HTMLTableElement>(null);
  const labelId = useId();
  const headingId = useId();
  const weekStart = firstDayOfWeek();

  useEffect(() => {
    if (!pendingFocus.current) return;
    pendingFocus.current = false;
    gridRef.current?.querySelector<HTMLElement>('[data-focused-day]')?.focus();
  });

  const unavailable = (date: IsoDate): boolean =>
    (min !== undefined && compareDates(date, min) < 0) ||
    (max !== undefined && compareDates(date, max) > 0) ||
    isDateDisabled?.(date) === true;

  const pick = (date: IsoDate): void => {
    if (unavailable(date)) return;
    setFocused(date);
    if (props.mode !== 'range') {
      props.onChange(date);
      return;
    }
    const { start, end } = props.value;
    // A first pick (or a pick after a complete range) starts a new range; the second ends it, in either order.
    if (start === null || end !== null) props.onChange({ start: date, end: null });
    else if (compareDates(date, start) < 0) props.onChange({ start: date, end: start });
    else props.onChange({ start, end: date });
  };

  const month = startOfMonth(focused);
  const previousMonth = addMonths(month, -1);
  const nextMonth = addMonths(month, 1);
  const canGoBack = min === undefined || compareDates(addDays(month, -1), min) >= 0;
  const canGoForward = max === undefined || compareDates(nextMonth, max) <= 0;

  const turnPage = (target: IsoDate, stillPossible: boolean): void => {
    setFocused(clampDate(target, min, max));
    // The button about to be disabled would drop focus to the page: hand it to the grid instead.
    if (!stillPossible) pendingFocus.current = true;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, date: IsoDate): void => {
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
    const next = moveFor(event, date, weekStart, rtl);
    if (next === undefined) return;
    event.preventDefault();
    pendingFocus.current = true;
    setFocused(clampDate(next, min, max));
  };

  const weekdays = monthGrid(month, weekStart)[0] ?? [];
  const nameOf = (date: IsoDate): string => {
    const full = formatDate(date, 'full');
    if (unavailable(date)) return t('ui.calendar.unavailable', { date: full });
    if (range?.start === date && range.end !== null && range.end !== date) {
      return t('ui.calendar.rangeStart', { date: full });
    }
    if (range?.end === date && range.start !== date) return t('ui.calendar.rangeEnd', { date: full });
    if (date === today) return t('ui.calendar.todayHint', { date: full });
    return full;
  };

  return (
    <div className={styles['calendar']} data-ui="calendar">
      <span id={labelId} className={hidden['visually-hidden']}>
        {label}
      </span>
      <div className={styles['header']}>
        <IconButton
          icon="chevronLeft"
          label={t('ui.calendar.previousMonth')}
          size="sm"
          tooltip={false}
          disabled={!canGoBack}
          onClick={() => {
            turnPage(addMonths(focused, -1), min === undefined || compareDates(addDays(previousMonth, -1), min) >= 0);
          }}
        />
        <span id={headingId} className={styles['heading']} aria-live="polite">
          {formatDate(month, 'monthYear')}
        </span>
        <IconButton
          icon="chevronRight"
          label={t('ui.calendar.nextMonth')}
          size="sm"
          tooltip={false}
          disabled={!canGoForward}
          onClick={() => {
            turnPage(addMonths(focused, 1), max === undefined || compareDates(addMonths(nextMonth, 1), max) <= 0);
          }}
        />
      </div>
      <GridBase ref={gridRef} aria-labelledby={`${labelId} ${headingId}`} className={styles['grid']}>
        <thead>
          <tr>
            {weekdays.map((date) => (
              <th
                key={dayOfWeek(date)}
                scope="col"
                abbr={formatDate(date, 'weekdayLong')}
                className={styles['weekday']}
              >
                {formatDate(date, 'weekdayNarrow')}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {monthGrid(month, weekStart).map((week) => (
            <tr key={week[0]}>
              {week.map((date) => {
                if (startOfMonth(date) !== month) return <td key={date} className={styles['cell']} />;
                const isFocused = date === focused;
                const selected = range === undefined ? date === single : date === range.start || date === range.end;
                const blocked = unavailable(date);
                return (
                  <td
                    key={date}
                    aria-selected={selected}
                    className={cx(styles['cell'], range !== undefined && inRange(date, range) && styles['in-range'])}
                    data-range-start={range !== undefined && isBandEnd(range, 'start', date) ? '' : undefined}
                    data-range-end={range !== undefined && isBandEnd(range, 'end', date) ? '' : undefined}
                  >
                    <Pressable
                      data-ui="calendar-day"
                      tabIndex={isFocused ? 0 : -1}
                      aria-label={nameOf(date)}
                      disabled={blocked}
                      focusableWhenDisabled
                      data-focused-day={isFocused ? '' : undefined}
                      data-selected={selected ? '' : undefined}
                      data-today={date === today ? '' : undefined}
                      inset
                      className={styles['day']}
                      onClick={() => {
                        pick(date);
                      }}
                      onFocus={() => {
                        if (!isFocused) setFocused(date);
                      }}
                      onKeyDown={(event) => {
                        onKeyDown(event, date);
                      }}
                    >
                      {formatDate(date, 'day')}
                    </Pressable>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </GridBase>
    </div>
  );
}
