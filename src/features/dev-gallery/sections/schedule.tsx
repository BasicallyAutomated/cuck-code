/**
 * Schedule views (Wave 2, calendar): TimeGrid (a week and a day), MonthGrid, AgendaList and WeekStrip, on fixed
 * dates around Wednesday, October 14, 2026 at 10:20, so the screenshots never move. Times are local wall-clock
 * values, exactly what the views take.
 */
import { useState } from 'react';
import { t } from '../../../copy/index.ts';
import {
  AgendaList,
  MonthGrid,
  Stack,
  Text,
  TimeGrid,
  useAnnounce,
  WeekStrip,
  weekOf,
  type ScheduleEvent,
} from '@cuckcode/ui';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import styles from './schedule.module.css';

const TODAY = '2026-10-14';
const NOW = `${TODAY}T10:20`;
const WEEK = weekOf(TODAY);

const EVENTS: readonly ScheduleEvent[] = [
  {
    id: 'standup',
    title: t('gallery.schedule.events.standup'),
    start: '2026-10-14T09:30',
    end: '2026-10-14T09:45',
    tone: 'accent',
  },
  {
    id: 'sync',
    title: t('gallery.schedule.events.sync'),
    start: '2026-10-12T14:00',
    end: '2026-10-12T15:00',
    tone: 'accent',
  },
  {
    id: 'interview',
    title: t('gallery.schedule.events.interview'),
    start: '2026-10-12T14:15',
    end: '2026-10-12T15:00',
    tone: 'warning',
  },
  {
    id: 'call',
    title: t('gallery.schedule.events.call'),
    start: '2026-10-12T14:30',
    end: '2026-10-12T15:30',
    tone: 'danger',
  },
  {
    id: 'review',
    title: t('gallery.schedule.events.review'),
    start: '2026-10-13T11:00',
    end: '2026-10-13T12:00',
    tone: 'accent',
    detail: t('gallery.schedule.places.studio'),
  },
  {
    id: 'lunch',
    title: t('gallery.schedule.events.lunch'),
    start: '2026-10-14T12:30',
    end: '2026-10-14T13:30',
    tone: 'success',
    detail: t('gallery.schedule.places.cafe'),
  },
  {
    id: 'flight',
    title: t('gallery.schedule.events.flight'),
    start: '2026-10-15T22:00',
    end: '2026-10-16T06:00',
    tone: 'warning',
    detail: t('gallery.schedule.places.gate'),
  },
  {
    id: 'yoga',
    title: t('gallery.schedule.events.yoga'),
    start: '2026-10-15T08:00',
    end: '2026-10-15T09:00',
    tone: 'success',
  },
  {
    id: 'release',
    title: t('gallery.schedule.events.release'),
    start: '2026-10-14',
    end: '2026-10-15',
    allDay: true,
    tone: 'danger',
  },
  {
    id: 'offsite',
    title: t('gallery.schedule.events.offsite'),
    start: '2026-10-16',
    end: '2026-10-19',
    allDay: true,
    tone: 'success',
    detail: t('gallery.schedule.places.lisbon'),
  },
  {
    id: 'planning',
    title: t('gallery.schedule.events.planning'),
    start: '2026-10-14T15:00',
    end: '2026-10-14T17:00',
    tone: 'accent',
  },
  {
    id: 'retro',
    title: t('gallery.schedule.events.retro'),
    start: '2026-10-14T16:00',
    end: '2026-10-14T17:00',
    tone: 'neutral',
  },
  {
    id: 'retro-2',
    title: t('gallery.schedule.events.retro'),
    start: '2026-10-02T16:00',
    end: '2026-10-02T17:00',
    tone: 'neutral',
  },
  {
    id: 'review-2',
    title: t('gallery.schedule.events.review'),
    start: '2026-10-21T11:00',
    end: '2026-10-21T12:00',
    tone: 'accent',
  },
  {
    id: 'lunch-2',
    title: t('gallery.schedule.events.lunch'),
    start: '2026-10-27T12:30',
    end: '2026-10-27T13:30',
    tone: 'success',
  },
];

const details = () => <Text size="sm">{t('gallery.schedule.details')}</Text>;

export function ScheduleSection() {
  const announce = useAnnounce();
  const [day, setDay] = useState(TODAY);
  return (
    <GallerySection name="schedule" title={t('gallery.schedule.title')}>
      <Stack gap="6">
        <Specimen caption={t('gallery.schedule.captions.week')}>
          <div className={styles['frame']}>
            <TimeGrid
              label={t('gallery.schedule.labels.week')}
              days={WEEK}
              events={EVENTS}
              now={NOW}
              scrollToHour={8}
              renderEventDetails={details}
              slotHint={t('gallery.schedule.slotHint')}
              onSlotSelect={(slot) => {
                announce(t('gallery.schedule.picked', { time: slot.start }));
              }}
            />
          </div>
        </Specimen>
        <Specimen caption={t('gallery.schedule.captions.day')}>
          <div className={styles['frame']}>
            <TimeGrid
              label={t('gallery.schedule.labels.day')}
              days={[TODAY]}
              events={EVENTS}
              now={NOW}
              scrollToHour={9}
              slotMinutes={30}
            />
          </div>
        </Specimen>
        <Specimen caption={t('gallery.schedule.captions.month')}>
          <MonthGrid
            label={t('gallery.schedule.labels.month')}
            month={TODAY}
            events={EVENTS}
            now={NOW}
            maxEventsPerDay={2}
            renderEventDetails={details}
            onDaySelect={(date) => {
              announce(t('gallery.schedule.dayPicked', { date }));
            }}
          />
        </Specimen>
        <Specimen caption={t('gallery.schedule.captions.strip')}>
          <WeekStrip
            label={t('gallery.schedule.labels.strip')}
            days={WEEK}
            value={day}
            onChange={setDay}
            today={TODAY}
            markedDates={['2026-10-12', '2026-10-13', TODAY, '2026-10-15']}
          />
        </Specimen>
        <Specimen caption={t('gallery.schedule.captions.agenda')}>
          <AgendaList
            label={t('gallery.schedule.labels.agenda')}
            days={WEEK}
            events={EVENTS}
            now={NOW}
            headingLevel={3}
            renderEventDetails={details}
          />
        </Specimen>
      </Stack>
    </GallerySection>
  );
}
