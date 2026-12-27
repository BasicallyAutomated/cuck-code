/**
 * A machine's last 24 hours (5-minute peaks of everything's memory use) and its event list: admissions, waits,
 * pauses, memory kills, pressure steps, schedule windows — so "why did that crash" has an answer.
 */
import { ActivityList, formatBytes, Heading, Sparkline, Stack, Text, type Tone } from '@cuckcode/ui';
import type { FleetEventItem, FleetMachine } from '../../../api/contract/index.ts';
import { useCopy, type CopyText } from '../../../copy/index.ts';

type T = ReturnType<typeof useCopy>;

const ACTIONS = ['freeze', 'thaw', 'stop'] as const;
const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'short' });
const timeOf = (iso: string): string => timeFormat.format(new Date(iso));

function eventTitle(t: T, event: FleetEventItem): CopyText {
  switch (event.kind) {
    case 'schedule': {
      const window = event.detail['window'];
      return typeof window === 'string'
        ? t('fleet.board.events.schedule', { window })
        : t('fleet.board.events.scheduleBase');
    }
    case 'pressure': {
      const step = event.detail['step'];
      const known = step === 'tight' || step === 'shedding' || step === 'stopped' ? step : 'normal';
      return t('fleet.board.events.pressure', { step: t(`fleet.board.step.${known}`) });
    }
    case 'control-missing': {
      const action = ACTIONS.find((candidate) => candidate === event.detail['action']) ?? 'stop';
      return t('fleet.board.events.controlMissing', { action: t(`fleet.board.events.action.${action}`) });
    }
    case 'spilled': {
      const from = event.detail['from'];
      return t('fleet.board.events.spilled', { from: typeof from === 'string' ? from : '' });
    }
    case 'inversion': {
      const waiting = event.detail['waiting'];
      const holder = event.detail['holder'];
      return t('fleet.board.events.inversion', {
        waiting: typeof waiting === 'string' ? waiting : '',
        holder: typeof holder === 'string' ? holder : '',
      });
    }
    case 'idle-alarm':
      return t('fleet.board.events.idleAlarm');
    case 'orphaned':
      return t('fleet.board.events.orphaned');
    case 'admitted':
    case 'waited':
    case 'ended':
    case 'killed':
    case 'paused':
    case 'resumed':
    case 'reservation':
    case 'frozen':
    case 'thawed':
    case 'stopped':
      return t(`fleet.board.events.${event.kind}`);
  }
}

const TONES: Readonly<Partial<Record<FleetEventItem['kind'], Tone>>> = {
  killed: 'danger',
  stopped: 'danger',
  frozen: 'warning',
  pressure: 'warning',
  'control-missing': 'warning',
  'idle-alarm': 'warning',
  inversion: 'warning',
  orphaned: 'warning',
  admitted: 'success',
};

export function History({ machine, since }: { readonly machine: FleetMachine; readonly since: string }) {
  const t = useCopy();
  const points = machine.history;
  const peak = points.reduce<(typeof points)[number] | null>(
    (best, point) =>
      best === null || point.appBytes + point.otherBytes > best.appBytes + best.otherBytes ? point : best,
    null,
  );
  return (
    <Stack gap="3">
      <Stack gap="1">
        <Heading level={3} size="sm">
          {t('fleet.board.history.title')}
        </Heading>
        {points.length < 2 || peak === null ? (
          <Text size="sm" tone="subtle">
            {t('fleet.board.history.none')}
          </Text>
        ) : (
          <figure aria-label={t('fleet.board.history.label', { machine: machine.label })} data-fleet-history>
            <Sparkline values={points.map((point) => point.appBytes + point.otherBytes)} />
            <Text size="sm" tone="subtle">
              {t('fleet.board.history.peak', {
                memory: formatBytes(peak.appBytes + peak.otherBytes),
                time: timeOf(peak.at),
              })}
            </Text>
          </figure>
        )}
        <Text size="sm" tone="subtle">
          {t('fleet.board.history.since', { time: timeOf(since) })}
        </Text>
      </Stack>
      <Stack gap="2">
        <Heading level={3} size="sm">
          {t('fleet.board.events.title')}
        </Heading>
        {machine.events.length === 0 ? (
          <Text size="sm" tone="subtle">
            {t('fleet.board.events.none')}
          </Text>
        ) : (
          <ActivityList
            items={machine.events.slice(0, 12).map((event, index) => ({
              id: `${event.at}-${event.kind}-${String(index)}`,
              title: eventTitle(t, event),
              detail: event.jobId ?? undefined,
              at: event.at,
              tone: TONES[event.kind] ?? 'neutral',
            }))}
          />
        )}
      </Stack>
    </Stack>
  );
}
