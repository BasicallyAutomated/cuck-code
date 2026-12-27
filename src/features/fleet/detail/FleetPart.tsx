/**
 * The fleet board's part of a machine's details (A2.40, ledger A3.11), under the details' header on the Machines page:
 * what its engine can enforce, its memory (the app's use, everything else's, free) and the app's reservation, what
 * runs there, what waits and why, and what ended on its own; how firmly it holds a job, its GPUs, the pressure
 * ladder's step, its controls, schedule, 24-hour history and notes (../board, ../ops). Reasons arrive as structured
 * facts and are worded here (../reasons.ts). The name, the state chip and how it is connected are the header's
 * (./MachineDetail.tsx).
 */
import { ActivityList, DescriptionList, Heading, Inline, Stack, Text, UsageMeterList } from '@cuckcode/ui';
import type { FleetMachine } from '../../../api/contract/index.ts';
import { formatCount } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { Controls, Enforcement, History, Jobs, SwarmPeerNote } from '../board/index.ts';
import { MachineNotes } from '../ops/index.ts';
import { endText, queuedText } from '../reasons.ts';

export function FleetPart({
  machine,
  historySince,
}: {
  readonly machine: FleetMachine;
  readonly historySince: string;
}) {
  const t = useCopy();
  const { reservation, reserved, memory } = machine;
  return (
    <Stack gap="4">
      <Stack gap="2">
        {reservation === null && machine.engine === null ? null : (
          <Inline gap="2" wrap>
            {reservation === null ? (
              <Text size="sm" tone="subtle">
                {t('fleet.badge.monitored')}
              </Text>
            ) : null}
            {machine.engine !== null && !machine.engine.cpuCap ? (
              <Text size="sm" tone="subtle">
                {t('fleet.badge.noCpuCap')}
              </Text>
            ) : null}
          </Inline>
        )}
        <SwarmPeerNote machineId={machine.id} />
        {machine.engine === null ? null : (
          <Text size="sm" tone="subtle">
            {t('fleet.engine', {
              engine: machine.engine.engine,
              version: machine.engine.version,
              mode: machine.engine.mode,
              runtime: machine.engine.runtime,
            })}
          </Text>
        )}
      </Stack>

      {memory === null ? (
        <Text size="sm" tone="subtle">
          {t('fleet.memory.unknown')}
        </Text>
      ) : (
        <UsageMeterList
          label={t('fleet.memory.label', { machine: machine.label })}
          meters={[
            {
              id: 'app',
              label: t('fleet.memory.app'),
              used: memory.appBytes,
              limit: memory.totalBytes,
              format: 'bytes',
              showLevel: false,
            },
            {
              id: 'other',
              label: t('fleet.memory.other'),
              used: memory.otherBytes,
              limit: memory.totalBytes,
              format: 'bytes',
              showLevel: false,
            },
            ...(reservation === null
              ? []
              : [
                  {
                    id: 'reserved',
                    label: t('fleet.memory.reserved'),
                    used: reserved.memoryBytes,
                    limit: reservation.memoryBytes,
                    format: 'bytes' as const,
                    caption: t('fleet.memory.reservedCaption', {
                      jobs: formatCount(reserved.jobs),
                      maxJobs: formatCount(reservation.maxJobs),
                      cores: formatCount(reserved.cores),
                      reservationCores: formatCount(reservation.cores),
                    }),
                  },
                ]),
          ]}
        />
      )}

      <DescriptionList
        layout="columns"
        label={t('fleet.facts.label', { machine: machine.label })}
        items={[
          {
            id: 'cores',
            term: t('fleet.facts.cores'),
            details: machine.cores === null ? '—' : formatCount(machine.cores),
          },
          {
            id: 'pressure',
            term: t('fleet.facts.pressure'),
            details:
              machine.pressure === null
                ? t('fleet.facts.pressureNone')
                : t('fleet.facts.pressureValue', {
                    some: formatCount(Math.round(machine.pressure.someAvg10)),
                    full: formatCount(Math.round(machine.pressure.fullAvg10)),
                  }),
          },
        ]}
      />

      <Enforcement machine={machine} />

      <Jobs machine={machine} />

      <Stack gap="2">
        <Heading level={3} size="sm">
          {t('fleet.queue.title')}
        </Heading>
        {machine.queue.length === 0 ? (
          <Text size="sm" tone="subtle">
            {t('fleet.queue.none')}
          </Text>
        ) : (
          <DescriptionList
            layout="properties"
            label={t('fleet.queue.title')}
            items={machine.queue.map((job) => ({
              id: job.id,
              term: `${t('fleet.queue.position', { position: formatCount(job.position) })} ${job.label}`,
              details: queuedText(t, job.reason, job.ahead),
            }))}
          />
        )}
      </Stack>

      <Stack gap="2">
        <Heading level={3} size="sm">
          {t('fleet.recent.title')}
        </Heading>
        {machine.recent.length === 0 ? (
          <Text size="sm" tone="subtle">
            {t('fleet.recent.none')}
          </Text>
        ) : (
          <ActivityList
            items={machine.recent.map((ended) => ({
              id: `${ended.id}-${ended.at}`,
              title: ended.label,
              detail: endText(t, ended.end),
              at: ended.at,
              tone: ended.end.kind === 'idle-stopped' ? 'neutral' : 'danger',
            }))}
          />
        )}
      </Stack>

      <Controls machine={machine} />

      <History machine={machine} since={historySince} />

      <MachineNotes machine={machine} />
    </Stack>
  );
}
