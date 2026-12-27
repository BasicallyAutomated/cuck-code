/**
 * The supervisor chip's content (A2b.8, A2b.13): one button with the project's light ("Supervisor: on track"), a
 * danger callout while the organisation's spend tripwire holds its billed work (what tripped it, the equivalent spend
 * apart, who spent it, the turns it stopped and the runs waiting; Resume for an admin, and a link to its settings), and a
 * sheet with the watched agents' latest steps: what was seen (server text) and what the supervisor did about it.
 * Presentational, four states through StateView: ./SupervisorChip.tsx fetches.
 */
import { useState } from 'react';
import type {
  CodeSupervisorStatus,
  SpendTripwireStatus,
  SupervisorEvent,
  SupervisorSignal,
} from '../../../../api/contract/index.ts';
import { formatCount, formatList, pluralForm } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import {
  Badge,
  Button,
  Callout,
  Dialog,
  formatValue,
  Inline,
  ListRow,
  RowList,
  Stack,
  StateView,
  Text,
  type AsyncState,
  type IconName,
  type Tone,
} from '@cuckcode/ui';

export interface SupervisorContentProps {
  readonly state: AsyncState<CodeSupervisorStatus>;
  /** Null while it loads or when it cannot be read (the chip then says nothing about it). */
  readonly tripwire: SpendTripwireStatus | null;
  readonly resuming: boolean;
  readonly onResume: () => void;
  /** Opens the tripwire's settings on the Spending tab; absent where that tab does not ship. */
  readonly onSettings?: () => void;
}

// The light's names as object keys, so the design-values lint reads no colour literal.
const TONES: Readonly<Record<SupervisorSignal, Tone>> = { green: 'success', amber: 'warning', red: 'danger' };
const ICONS: Readonly<Record<SupervisorSignal, IconName>> = { green: 'check', amber: 'agent', red: 'warning' };

const dollars = (value: number): string => formatValue(value, { kind: 'currency', currency: 'USD' });

/** What tripped it, in words: the rule ("$16.40 was billed in 15 minutes, past the $15.00 limit"), else the old rule. */
function useTripLines(trip: NonNullable<SpendTripwireStatus['trip']>): string[] {
  const t = useCopy();
  if (trip.rule === undefined || trip.rule === null)
    return [
      t(`code.supervisor.trippedDetail.${pluralForm(trip.pausedRuns)}`, {
        rate: dollars(trip.rateUsdPerHour),
        baseline: dollars(trip.baselineUsdPerHour),
        factor: formatCount(trip.factor),
        count: formatCount(trip.pausedRuns),
      }),
    ];
  const minutes = trip.rule.windowMinutes;
  const hours = minutes / 60;
  const window =
    minutes >= 60 && minutes % 60 === 0
      ? t(`code.supervisor.window.hours.${pluralForm(hours)}`, { count: formatCount(hours) })
      : t(`code.supervisor.window.minutes.${pluralForm(minutes)}`, { count: formatCount(minutes) });
  return [
    t('code.supervisor.trippedRule', {
      spent: dollars(trip.billedUsd ?? 0),
      window,
      amount: dollars(trip.rule.maxUsd),
    }),
    ...((trip.equivalentUsd ?? 0) > 0
      ? [t('code.supervisor.trippedEquivalent', { amount: dollars(trip.equivalentUsd ?? 0) })]
      : []),
    ...(trip.pausedRuns > 0
      ? [t(`code.supervisor.waiting.${pluralForm(trip.pausedRuns)}`, { count: formatCount(trip.pausedRuns) })]
      : []),
  ];
}

function TripDetail({ trip }: { readonly trip: NonNullable<SpendTripwireStatus['trip']> }) {
  const t = useCopy();
  const lines = useTripLines(trip);
  const contributors = trip.contributors ?? [];
  const stopped = trip.stoppedTurns ?? [];
  return (
    <Stack gap="2">
      {lines.map((line) => (
        <Text key={line} size="sm">
          {line}
        </Text>
      ))}
      {contributors.length === 0 ? null : (
        <Stack gap="1" as="ul" aria-label={t('code.supervisor.spentBy')}>
          {contributors.map((entry) => (
            <Stack as="li" key={`${entry.sessionId ?? entry.label}-${entry.accountLabel ?? ''}`}>
              <Text size="sm" tone="muted">
                {entry.accountLabel === null
                  ? t('code.supervisor.contributorNoAccount', { label: entry.label, amount: dollars(entry.usd) })
                  : t('code.supervisor.contributor', {
                      label: entry.label,
                      account: entry.accountLabel,
                      amount: dollars(entry.usd),
                    })}
              </Text>
            </Stack>
          ))}
        </Stack>
      )}
      {stopped.length === 0 ? null : (
        <Text size="sm">
          {t(`code.supervisor.stopped.${pluralForm(stopped.length)}`, {
            names: formatList(stopped.map((turn) => (turn.title === '' ? t('code.supervisor.untitled') : turn.title))),
          })}
        </Text>
      )}
    </Stack>
  );
}

function Tripped({
  tripwire,
  resuming,
  onResume,
  onSettings,
}: {
  readonly tripwire: SpendTripwireStatus;
  readonly resuming: boolean;
  readonly onResume: () => void;
  readonly onSettings: (() => void) | undefined;
}) {
  const t = useCopy();
  const trip = tripwire.trip;
  return (
    <Callout tone="danger" icon="warning" title={t('code.supervisor.tripped')}>
      <Stack gap="3">
        {trip === null ? null : <TripDetail trip={trip} />}
        {tripwire.canManage ? null : (
          <Text size="sm" tone="muted">
            {t('code.supervisor.askAdmin')}
          </Text>
        )}
        <Inline gap="2" wrap>
          {tripwire.canManage ? (
            <Button variant="danger" size="sm" loading={resuming} onClick={onResume}>
              {t('code.supervisor.resume')}
            </Button>
          ) : null}
          {onSettings === undefined ? null : (
            <Button variant="ghost" size="sm" icon="settings" onClick={onSettings}>
              {t('code.supervisor.settings')}
            </Button>
          )}
        </Inline>
      </Stack>
    </Callout>
  );
}

function Steps({ events }: { readonly events: readonly SupervisorEvent[] }) {
  const t = useCopy();
  return (
    <RowList label={t('code.supervisor.stepsTitle')} empty={t('code.supervisor.noSteps')}>
      {events.map((event) => (
        <ListRow
          key={event.id}
          title={event.finding.evidence}
          description={t(`code.supervisor.action.${event.action.kind}`)}
          meta={[{ id: 'at', label: t('code.supervisor.at'), time: event.at }]}
          badges={
            <>
              <Badge tone={TONES[event.health]}>{t(`code.supervisor.health.${event.health}`)}</Badge>
              <Badge tone="neutral">{t(`code.supervisor.signal.${event.finding.kind}`)}</Badge>
            </>
          }
        />
      ))}
    </RowList>
  );
}

function Chip({ status }: { readonly status: CodeSupervisorStatus }) {
  const t = useCopy();
  const [open, setOpen] = useState(false);
  const label =
    status.targets.length === 0
      ? t('code.supervisor.quiet')
      : t('code.supervisor.chip', { state: t(`code.supervisor.health.${status.health}`) });
  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        icon={ICONS[status.health]}
        onClick={() => {
          setOpen(true);
        }}
      >
        {label}
      </Button>
      <Dialog open={open} onOpenChange={setOpen} title={t('code.supervisor.title')} presentation="sheet">
        <Stack gap="3">
          <Text tone="muted">{t('code.supervisor.intro')}</Text>
          <Steps events={status.events} />
        </Stack>
      </Dialog>
    </>
  );
}

export function SupervisorContent({ state, tripwire, resuming, onResume, onSettings }: SupervisorContentProps) {
  const t = useCopy();
  return (
    <Stack gap="2">
      {tripwire?.state === 'tripped' ? (
        <Tripped tripwire={tripwire} resuming={resuming} onResume={onResume} onSettings={onSettings} />
      ) : null}
      <StateView<CodeSupervisorStatus>
        state={state}
        label={t('code.supervisor.region')}
        errorTitle={t('code.supervisor.loadFailed')}
        isEmpty={(status) => status.targets.length === 0 && status.events.length === 0}
        empty={{ title: t('code.supervisor.emptyTitle'), description: t('code.supervisor.emptyHelp'), icon: 'agent' }}
      >
        {(status) => <Chip status={status} />}
      </StateView>
    </Stack>
  );
}
