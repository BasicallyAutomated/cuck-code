/**
 * A machine's controls for whoever may set its reservation (ledger A3.11): change the reservation live, edit its
 * schedule, pause or resume admissions. The schedule's windows are summarised on the card, the one in force marked.
 */
import { Button, FormDialog, Heading, Inline, NumberField, Stack, Text } from '@cuckcode/ui';
import { useState } from 'react';
import type { FleetMachine } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { useBoardControls } from './mutations.ts';
import { ScheduleDialog } from './ScheduleDialog.tsx';
import { windowText } from './schedule-form.ts';

const GIB = 1024 ** 3;

function ReservationDialog(props: {
  readonly machine: FleetMachine;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const t = useCopy();
  const { reservation } = useBoardControls(props.machine.id);
  const base = props.machine.baseReservation;
  const [memory, setMemory] = useState<number | null>(
    base === null ? null : Math.round((base.memoryBytes / GIB) * 10) / 10,
  );
  const [cores, setCores] = useState<number | null>(base?.cores ?? null);
  const [jobs, setJobs] = useState<number | null>(base?.maxJobs ?? null);
  const close = () => {
    props.onOpenChange(false);
  };
  return (
    <FormDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('fleet.board.reservation.dialogTitle', { machine: props.machine.label })}
      description={t('fleet.board.reservation.dialogDescription')}
      submitLabel={t('fleet.board.reservation.save')}
      pending={reservation.isPending}
      onSubmit={() => {
        if (memory === null || cores === null || jobs === null) return;
        reservation.mutate(
          { memoryBytes: Math.round(memory * GIB), cores, maxJobs: Math.round(jobs) },
          { onSuccess: close },
        );
      }}
    >
      <Stack gap="3">
        <NumberField
          label={t('fleet.board.reservation.memory')}
          value={memory}
          min={0.25}
          step={0.5}
          onChange={setMemory}
        />
        <NumberField
          label={t('fleet.board.reservation.cores')}
          value={cores}
          min={0.5}
          step={0.5}
          onChange={setCores}
        />
        <NumberField label={t('fleet.board.reservation.jobs')} value={jobs} min={1} step={1} onChange={setJobs} />
        {props.machine.isHub || props.machine.schedule !== null ? null : (
          <Button
            variant="ghost"
            onClick={() => {
              reservation.mutate(null, { onSuccess: close });
            }}
          >
            {t('fleet.board.reservation.turnOff')}
          </Button>
        )}
      </Stack>
    </FormDialog>
  );
}

export function Controls({ machine }: { readonly machine: FleetMachine }) {
  const t = useCopy();
  const { paused } = useBoardControls(machine.id);
  const [editing, setEditing] = useState<'reservation' | 'schedule' | null>(null);
  const schedule = machine.schedule;
  const active = schedule?.windows.find((window) => window.id === machine.activeWindowId) ?? null;
  return (
    <Stack gap="2">
      <Heading level={3} size="sm">
        {t('fleet.board.schedule.title')}
      </Heading>
      {schedule === null ? (
        <Text size="sm" tone="subtle">
          {t('fleet.board.schedule.none')}
        </Text>
      ) : (
        <Stack gap="1" as="ul">
          {schedule.windows.map((window) => (
            <li key={window.id}>
              <Text size="sm" weight={window.id === machine.activeWindowId ? 'semibold' : 'regular'}>
                {windowText(t, window, schedule.timeZone)}
              </Text>
            </li>
          ))}
          <li>
            <Text size="sm" tone="subtle">
              {active === null
                ? t('fleet.board.schedule.base')
                : t('fleet.board.schedule.active', { window: active.id })}
            </Text>
          </li>
        </Stack>
      )}
      <Inline gap="2" wrap>
        <Button
          size="sm"
          onClick={() => {
            setEditing('reservation');
          }}
        >
          {t('fleet.board.reservation.edit')}
        </Button>
        {machine.baseReservation === null ? null : (
          <Button
            size="sm"
            onClick={() => {
              setEditing('schedule');
            }}
          >
            {t('fleet.board.schedule.edit')}
          </Button>
        )}
        <Button
          size="sm"
          variant={machine.paused ? 'primary' : 'secondary'}
          loading={paused.isPending}
          onClick={() => {
            paused.mutate(!machine.paused);
          }}
        >
          {machine.paused ? t('fleet.board.resume') : t('fleet.board.pause')}
        </Button>
      </Inline>
      {editing === 'reservation' ? (
        <ReservationDialog
          machine={machine}
          open
          onOpenChange={(open) => {
            setEditing(open ? 'reservation' : null);
          }}
        />
      ) : null}
      {editing === 'schedule' ? (
        <ScheduleDialog
          machine={machine}
          open
          onOpenChange={(open) => {
            setEditing(open ? 'schedule' : null);
          }}
        />
      ) : null}
    </Stack>
  );
}
