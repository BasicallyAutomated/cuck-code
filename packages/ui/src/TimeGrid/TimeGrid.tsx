/**
 * TimeGrid — a day or week of events on hour rows (see TimeGridProps for the behaviour and keyboard).
 *
 * One scroller holds a sticky head (day names and the all-day lane) and the hours. The hours are two layers in one
 * box: the slot grid (an APG grid of Pressables with a roving tab stop, only with `onSlotSelect`; otherwise plain
 * row lines) and, above it, one list of event buttons per day placed by `layoutDay()` (percentages of the day and
 * of the overlap group's columns). Placement and wording live in lib/schedule.ts; the slot grid's keys follow
 * Calendar's (Pressable per cell, effect-driven focus after a move).
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { t } from '../adapters/strings.ts';
import type { IsoDate, TimeGridProps } from '../types.ts';
import { formatDate } from '../lib/dates.ts';
import {
  dateTimeAt,
  eventTimeText,
  formatDayLong,
  formatHour,
  formatTimeRangeLong,
  formatWeekdayShort,
  layoutDay,
  layoutLane,
  MINUTES_PER_DAY,
  minutesIntoDay,
  todayOf,
  useNow,
} from '../lib/schedule.ts';
import { CompositeGridBase, CompositeGridCellBase, CompositeGridRowBase } from '../primitives/GridBase.tsx';
import { Pressable } from '../primitives/Pressable.tsx';
import { ScheduleEventButton } from '../primitives/ScheduleEventButton.tsx';
import { ScrollBase } from '../primitives/ScrollBase.tsx';
import hidden from '../primitives/visually-hidden.module.css';
import styles from './TimeGrid.module.css';

const HOURS = 24;
const DEFAULT_START_HOUR = 8;
/** Page Up/Down move by this many hours. */
const PAGE_HOURS = 4;
/** Shorter than this, a block puts its time beside its title (one line). */
const SHORT_EVENT_MINUTES = 45;

const percent = (value: number): string => `${String(value * 100)}%`;

interface Cell {
  readonly day: number;
  readonly row: number;
}

export function TimeGrid({
  label,
  days,
  events,
  renderEventDetails,
  now,
  onSlotSelect,
  slotHint,
  slotMinutes = 60,
  scrollToHour,
}: TimeGridProps) {
  const current = useNow(now);
  const today = todayOf(current);
  const todayIndex = days.indexOf(today);
  const rows = MINUTES_PER_DAY / slotMinutes;
  const startHour =
    scrollToHour ??
    (todayIndex >= 0 ? Math.max(DEFAULT_START_HOUR, Math.floor(minutesIntoDay(current) / 60) - 1) : DEFAULT_START_HOUR);
  const firstRow = Math.min(rows - 1, Math.floor((startHour * 60) / slotMinutes));

  const [focus, setFocus] = useState<Cell>(() => ({ day: Math.max(todayIndex, 0), row: firstRow }));
  const focusDay = Math.min(focus.day, days.length - 1);
  const pendingFocus = useRef(false);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const hintId = useId();

  // The first view starts at `startHour`; later scrolls are the user's (another week keeps the position).
  const initialHour = useRef(startHour);
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    const canvas = canvasRef.current;
    if (scroller === null || canvas === null) return;
    // A quarter of an hour above it, so that hour's label is not cut by the sticky head.
    scroller.scrollTop = (canvas.offsetHeight * (initialHour.current - 0.25)) / HOURS;
  }, []);

  // Focus scrolled into view lands below the sticky head, not under it.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    const head = headRef.current;
    if (scroller === null || head === null || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      scroller.style.setProperty('--_head-size', `${String(head.offsetHeight)}px`);
    });
    observer.observe(head);
    return () => {
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!pendingFocus.current) return;
    pendingFocus.current = false;
    gridRef.current?.querySelector<HTMLElement>('[data-focused-slot]')?.focus();
  });

  const onGridKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
    const forward = rtl ? -1 : 1;
    const lastDay = days.length - 1;
    const pageRows = (PAGE_HOURS * 60) / slotMinutes;
    const from = { day: focusDay, row: focus.row };
    let next: Cell | undefined;
    switch (event.key) {
      case 'ArrowRight':
        next = { ...from, day: from.day + forward };
        break;
      case 'ArrowLeft':
        next = { ...from, day: from.day - forward };
        break;
      case 'ArrowDown':
        next = { ...from, row: from.row + 1 };
        break;
      case 'ArrowUp':
        next = { ...from, row: from.row - 1 };
        break;
      case 'Home':
        next = event.ctrlKey ? { day: 0, row: 0 } : { ...from, day: 0 };
        break;
      case 'End':
        next = event.ctrlKey ? { day: lastDay, row: rows - 1 } : { ...from, day: lastDay };
        break;
      case 'PageDown':
        next = { ...from, row: from.row + pageRows };
        break;
      case 'PageUp':
        next = { ...from, row: from.row - pageRows };
        break;
      default:
        return;
    }
    event.preventDefault();
    pendingFocus.current = true;
    setFocus({
      day: Math.min(Math.max(next.day, 0), lastDay),
      row: Math.min(Math.max(next.row, 0), rows - 1),
    });
  };

  const lane = layoutLane(events, days);
  const laneRows = lane.reduce((most, placement) => Math.max(most, placement.row + 1), 0);
  const interactive = onSlotSelect !== undefined;
  const style = { '--_days': String(days.length) } as CSSProperties;

  const hourStart = (row: number): boolean => row % (60 / slotMinutes) === 0;
  const slotName = (day: IsoDate, row: number): string =>
    formatTimeRangeLong(dateTimeAt(day, row * slotMinutes), dateTimeAt(day, (row + 1) * slotMinutes));

  return (
    <div className={styles['time-grid']} data-ui="time-grid" style={style}>
      <ScrollBase
        ref={scrollerRef}
        className={styles['scroller']}
        // Without slots or events nothing inside is focusable: the scroller itself is then the tab stop.
        {...(!interactive && renderEventDetails === undefined ? { regionLabel: label } : {})}
      >
        <div ref={headRef} className={styles['head']}>
          <span className={styles['corner']} aria-hidden="true" />
          {days.map((day) => (
            <div key={day} className={styles['day-head']} data-today={day === today ? '' : undefined}>
              <span className={styles['weekday']} aria-hidden="true">
                {formatWeekdayShort(day)}
              </span>
              <span className={styles['day-number']} aria-hidden="true">
                {formatDate(day, 'day')}
              </span>
              <span className={hidden['visually-hidden']}>
                {day === today ? t('ui.schedule.todayNamed', { date: formatDayLong(day) }) : formatDayLong(day)}
              </span>
            </div>
          ))}
          <span className={styles['lane-label']} aria-hidden="true">
            {t('ui.schedule.allDayLane')}
          </span>
          {lane.length === 0 ? (
            <span className={styles['lane']} />
          ) : (
            <ul
              className={styles['lane']}
              aria-label={t('ui.schedule.allDayEvents')}
              style={{ gridTemplateRows: `repeat(${String(laneRows)}, auto)` }}
            >
              {lane.map((placement) => (
                <li
                  key={placement.event.id}
                  className={styles['lane-item']}
                  style={{
                    gridColumn: `${String(placement.first + 1)} / ${String(placement.last + 2)}`,
                    gridRow: String(placement.row + 1),
                  }}
                >
                  <ScheduleEventButton
                    event={placement.event}
                    renderDetails={renderEventDetails}
                    shape="bar"
                    data-ui="time-grid-event"
                    continuesBefore={placement.continuesBefore}
                    continuesAfter={placement.continuesAfter}
                  >
                    <span className={styles['title']}>{placement.event.title}</span>
                  </ScheduleEventButton>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className={styles['body']}>
          <div className={styles['hours']} aria-hidden="true">
            {Array.from({ length: HOURS - 1 }, (_, index) => (
              <span key={index} className={styles['hour']} style={{ insetBlockStart: percent((index + 1) / HOURS) }}>
                {formatHour(index + 1)}
              </span>
            ))}
          </div>
          <div ref={canvasRef} className={styles['canvas']}>
            {interactive ? (
              <CompositeGridBase ref={gridRef} label={label} onKeyDown={onGridKeyDown} className={styles['slots']}>
                {Array.from({ length: rows }, (_, row) => (
                  <CompositeGridRowBase
                    key={row}
                    className={styles['slot-row']}
                    data-hour-start={hourStart(row) ? '' : undefined}
                  >
                    {days.map((day, dayIndex) => {
                      const focused = dayIndex === focusDay && row === focus.row;
                      return (
                        <CompositeGridCellBase key={day} className={styles['slot-cell']}>
                          <Pressable
                            data-ui="time-grid-slot"
                            appearance="bare"
                            inset
                            className={styles['slot']}
                            tabIndex={focused ? 0 : -1}
                            data-focused-slot={focused ? '' : undefined}
                            aria-label={slotName(day, row)}
                            aria-describedby={slotHint === undefined ? undefined : hintId}
                            onFocus={() => {
                              if (!focused) setFocus({ day: dayIndex, row });
                            }}
                            onClick={() => {
                              setFocus({ day: dayIndex, row });
                              onSlotSelect({
                                start: dateTimeAt(day, row * slotMinutes),
                                end: dateTimeAt(day, (row + 1) * slotMinutes),
                              });
                            }}
                          />
                        </CompositeGridCellBase>
                      );
                    })}
                  </CompositeGridRowBase>
                ))}
              </CompositeGridBase>
            ) : (
              <div className={styles['slots']} aria-hidden="true">
                {Array.from({ length: rows }, (_, row) => (
                  <div key={row} className={styles['slot-row']} data-hour-start={hourStart(row) ? '' : undefined}>
                    {days.map((day) => (
                      <div key={day} className={styles['slot-cell']} />
                    ))}
                  </div>
                ))}
              </div>
            )}
            {slotHint === undefined ? null : (
              <span id={hintId} className={hidden['visually-hidden']}>
                {slotHint}
              </span>
            )}

            {days.map((day, dayIndex) => {
              const segments = layoutDay(events, day);
              if (segments.length === 0) return null;
              return (
                <ul
                  key={day}
                  className={styles['column']}
                  aria-label={t('ui.schedule.dayEvents', { date: formatDayLong(day) })}
                  style={
                    {
                      insetInlineStart: percent(dayIndex / days.length),
                      '--_day-size': percent(1 / days.length),
                    } as CSSProperties
                  }
                >
                  {segments.map((segment) => (
                    <li
                      key={segment.event.id}
                      className={styles['segment']}
                      style={{
                        insetBlockStart: percent(segment.start / MINUTES_PER_DAY),
                        blockSize: percent((segment.end - segment.start) / MINUTES_PER_DAY),
                        insetInlineStart: percent(segment.column / segment.columns),
                        inlineSize: percent(1 / segment.columns),
                      }}
                    >
                      <ScheduleEventButton
                        event={segment.event}
                        renderDetails={renderEventDetails}
                        shape="block"
                        data-ui="time-grid-event"
                        short={segment.end - segment.start < SHORT_EVENT_MINUTES}
                        continuesBefore={segment.continuesBefore}
                        continuesAfter={segment.continuesAfter}
                      >
                        <span className={styles['title']}>{segment.event.title}</span>
                        <span className={styles['time']}>{eventTimeText(segment.event)}</span>
                        {segment.event.detail === undefined ? null : (
                          <span className={styles['detail']}>{segment.event.detail}</span>
                        )}
                      </ScheduleEventButton>
                    </li>
                  ))}
                </ul>
              );
            })}

            {todayIndex >= 0 ? (
              <span
                className={styles['now']}
                aria-hidden="true"
                data-ui="time-grid-now"
                style={{
                  insetBlockStart: percent(minutesIntoDay(current) / MINUTES_PER_DAY),
                  insetInlineStart: percent(todayIndex / days.length),
                  inlineSize: percent(1 / days.length),
                }}
              />
            ) : null}
          </div>
        </div>
      </ScrollBase>
    </div>
  );
}
