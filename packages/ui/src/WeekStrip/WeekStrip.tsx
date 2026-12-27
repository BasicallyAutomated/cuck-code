/**
 * WeekStrip — a sideways-scrolling row of days to pick one (see WeekStripProps). Base UI ToggleGroup gives the
 * group semantics, one tab stop and arrow-key focus; each day is a Pressable (aria-pressed) showing its weekday and
 * number, with a dot when it has events. A pick can be changed but never cleared, like SegmentedControl. The picked
 * day scrolls into view when it changes.
 */
import { Toggle } from '@base-ui/react/toggle';
import { ToggleGroup } from '@base-ui/react/toggle-group';
import { useEffect, useRef } from 'react';
import { t } from '../adapters/strings.ts';
import type { WeekStripProps } from '../types.ts';
import { formatDate, todayIso } from '../lib/dates.ts';
import { formatDayLong, formatWeekdayShort } from '../lib/schedule.ts';
import { Pressable } from '../primitives/Pressable.tsx';
import { ScrollBase } from '../primitives/ScrollBase.tsx';
import styles from './WeekStrip.module.css';

export function WeekStrip({ label, days, value, onChange, markedDates = [], today = todayIso() }: WeekStripProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const scroller = scrollerRef.current;
    const picked = scroller?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (scroller === null || picked === null || picked === undefined) return;
    // Sideways only (never the page): bring the picked day inside the strip's scrollport.
    const box = picked.getBoundingClientRect();
    const port = scroller.getBoundingClientRect();
    if (box.left < port.left) scroller.scrollLeft -= port.left - box.left;
    else if (box.right > port.right) scroller.scrollLeft += box.right - port.right;
  }, [value]);

  const nameOf = (date: string): string => {
    const base = date === today ? t('ui.schedule.todayNamed', { date: formatDayLong(date) }) : formatDayLong(date);
    return markedDates.includes(date) ? t('ui.schedule.marked', { date: base }) : base;
  };

  return (
    <ScrollBase ref={scrollerRef} className={styles['scroller']} tabIndex={-1}>
      <ToggleGroup
        aria-label={label}
        value={[value]}
        onValueChange={(next) => {
          const picked = next.find((candidate) => candidate !== value);
          if (picked !== undefined && days.includes(picked)) onChange(picked);
        }}
        className={styles['week-strip']}
        data-ui="week-strip"
      >
        {days.map((date) => (
          <Toggle
            key={date}
            value={date}
            aria-label={nameOf(date)}
            render={
              <Pressable
                appearance="segment"
                data-ui="week-strip-day"
                className={styles['day']}
                data-today={date === today ? '' : undefined}
                aria-current={date === today ? 'date' : undefined}
              />
            }
          >
            <span className={styles['weekday']}>{formatWeekdayShort(date)}</span>
            <span className={styles['number']}>{formatDate(date, 'day')}</span>
            <span className={styles['mark']} data-marked={markedDates.includes(date) ? '' : undefined} />
          </Toggle>
        ))}
      </ToggleGroup>
    </ScrollBase>
  );
}
