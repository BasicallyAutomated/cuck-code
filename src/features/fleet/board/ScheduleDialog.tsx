/**
 * Editing a machine's schedule (ledger A3.8): windows of days and hours in one time zone, each with its own
 * reservation. The first window that covers the moment wins; outside them the base reservation applies.
 */
import { Button, CheckboxGroup, FormDialog, NumberField, Stack, TextField, type FormFieldError } from '@cuckcode/ui';
import { useState } from 'react';
import type { FleetMachine } from '../../../api/contract/index.ts';
import { useCopy, type CopyText } from '../../../copy/index.ts';
import { useBoardControls } from './mutations.ts';
import { draftOf, scheduleOf, WEEKDAYS, type Weekday, type WindowDraft } from './schedule-form.ts';

const browserZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function ScheduleDialog(props: {
  readonly machine: FleetMachine;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const t = useCopy();
  const { schedule } = useBoardControls(props.machine.id);
  const current = props.machine.schedule;
  const [zone, setZone] = useState(current?.timeZone ?? browserZone());
  const [rows, setRows] = useState<readonly WindowDraft[]>(current?.windows.map(draftOf) ?? []);
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const update = (index: number, patch: Partial<WindowDraft>) => {
    setRows((all) => all.map((row, at) => (at === index ? { ...row, ...patch } : row)));
  };
  const base = props.machine.baseReservation;
  const add = () => {
    setRows((all) => [
      ...all,
      {
        id: `w${String(Date.now() % 1_000_000)}`,
        days: ['1', '2', '3', '4', '5'],
        from: '08:00',
        to: '18:00',
        memoryGiB: base === null ? 4 : Math.max(1, Math.round(base.memoryBytes / 1024 ** 3 / 4)),
        cores: base === null ? 2 : Math.max(1, Math.round(base.cores / 4)),
        jobs: 1,
      },
    ]);
  };
  const submit = () => {
    const result = scheduleOf(zone.trim(), rows);
    if ('badRow' in result) {
      setErrors([
        { fieldId: `fleet-window-${String(result.badRow)}-from`, message: t('fleet.board.schedule.badTime') },
      ]);
      return;
    }
    setErrors([]);
    schedule.mutate(result.schedule.windows.length === 0 ? null : result.schedule, {
      onSuccess: () => {
        props.onOpenChange(false);
      },
    });
  };
  return (
    <FormDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('fleet.board.schedule.dialogTitle', { machine: props.machine.label })}
      description={t('fleet.board.schedule.dialogDescription')}
      submitLabel={t('fleet.board.schedule.save')}
      onSubmit={submit}
      errors={errors}
      pending={schedule.isPending}
      size="lg"
    >
      <Stack gap="4">
        <TextField label={t('fleet.board.schedule.zone')} value={zone} onChange={setZone} />
        {rows.map((row, index) => (
          <Stack
            key={row.id}
            gap="2"
            role="group"
            aria-label={`${t('fleet.board.schedule.title')} ${String(index + 1)}` as CopyText}
          >
            <CheckboxGroup<Weekday>
              label={t('fleet.board.schedule.days')}
              columns={2}
              groups={[
                {
                  id: 'days',
                  options: WEEKDAYS.map((day) => ({ value: day, label: t(`fleet.board.schedule.weekday.d${day}`) })),
                },
              ]}
              value={row.days}
              onChange={(days) => {
                update(index, { days });
              }}
            />
            <TextField
              id={`fleet-window-${String(index)}-from`}
              label={t('fleet.board.schedule.from')}
              value={row.from}
              onChange={(from) => {
                update(index, { from });
              }}
            />
            <TextField
              label={t('fleet.board.schedule.to')}
              value={row.to}
              onChange={(to) => {
                update(index, { to });
              }}
            />
            <NumberField
              label={t('fleet.board.reservation.memory')}
              value={row.memoryGiB}
              min={0.25}
              step={0.5}
              onChange={(memoryGiB) => {
                update(index, { memoryGiB });
              }}
            />
            <NumberField
              label={t('fleet.board.reservation.cores')}
              value={row.cores}
              min={0.5}
              step={0.5}
              onChange={(cores) => {
                update(index, { cores });
              }}
            />
            <NumberField
              label={t('fleet.board.reservation.jobs')}
              value={row.jobs}
              min={1}
              step={1}
              onChange={(jobs) => {
                update(index, { jobs });
              }}
            />
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setRows((all) => all.filter((_, at) => at !== index));
              }}
            >
              {t('fleet.board.schedule.remove', { window: row.id })}
            </Button>
          </Stack>
        ))}
        <Button size="sm" icon="plus" onClick={add}>
          {t('fleet.board.schedule.add')}
        </Button>
      </Stack>
    </FormDialog>
  );
}
