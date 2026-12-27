/**
 * AgendaList — upcoming events grouped by day (see AgendaListProps). An ordered list of days, each a heading and a
 * list of event rows; the rows are ScheduleEventButtons (the same popover as the grids' events).
 */
import { useId } from 'react';
import { t } from '../adapters/strings.ts';
import type { AgendaListProps, IsoDate } from '../types.ts';
import { Heading } from '../Heading/Heading.tsx';
import { eventTimeText, eventsOnDay, formatDayLong, todayOf, useNow } from '../lib/schedule.ts';
import { ScheduleEventButton } from '../primitives/ScheduleEventButton.tsx';
import styles from './AgendaList.module.css';

function DayGroup({
  date,
  today,
  props,
}: {
  readonly date: IsoDate;
  readonly today: boolean;
  readonly props: AgendaListProps;
}) {
  const headingId = useId();
  const events = eventsOnDay(props.events, date);
  return (
    <li className={styles['day']} data-today={today ? '' : undefined}>
      <Heading level={props.headingLevel ?? 2} size="sm" id={headingId}>
        <span className={styles['heading']}>
          <span>{formatDayLong(date)}</span>
          {today ? <span className={styles['today']}>{t('ui.schedule.today')}</span> : null}
        </span>
      </Heading>
      <ul className={styles['events']} aria-labelledby={headingId}>
        {events.map((event) => (
          <li key={event.id} className={styles['event']}>
            <ScheduleEventButton
              event={event}
              renderDetails={props.renderEventDetails}
              shape="row"
              data-ui="agenda-event"
            >
              <span className={styles['time']}>{eventTimeText(event)}</span>
              <span className={styles['text']}>
                <span className={styles['title']}>{event.title}</span>
                {event.detail === undefined ? null : <span className={styles['detail']}>{event.detail}</span>}
              </span>
            </ScheduleEventButton>
          </li>
        ))}
      </ul>
    </li>
  );
}

export function AgendaList(props: AgendaListProps) {
  const today = todayOf(useNow(props.now));
  const days = props.days.filter((date) => eventsOnDay(props.events, date).length > 0);
  return (
    <ol className={styles['agenda-list']} aria-label={props.label} data-ui="agenda-list">
      {days.map((date) => (
        <DayGroup key={date} date={date} today={date === today} props={props} />
      ))}
    </ol>
  );
}
