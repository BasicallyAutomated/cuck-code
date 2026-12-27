/**
 * The Schedules tab's drawing (A5.5), from the project's schedules in their four states (loading, error, empty, the
 * lists): a form to add one (the prompt, the cron, the mode), each schedule with when it runs and how often it has,
 * and the latest runs (each a session of its own). Pure: the data and the actions come in as props
 * (./SchedulesPanel.tsx connects them).
 */
import { useState } from 'react';
import {
  Badge,
  Button,
  ListRow,
  RowList,
  ScrollArea,
  Select,
  SettingsSection,
  Stack,
  StateView,
  Text,
  TextArea,
  TextField,
  type AsyncState,
} from '@cuckcode/ui';
import type {
  CodeSchedule,
  CodeScheduleMode,
  CodeSchedules,
  CreateCodeScheduleRequest,
} from '../../../../api/contract/index.ts';
import { CODE_SCHEDULE_MODES } from '../../../../api/contract/index.ts';
import { pluralForm } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';

export interface SchedulesViewProps {
  readonly state: AsyncState<CodeSchedules>;
  readonly onAdd: (body: CreateCodeScheduleRequest) => void;
  readonly onDelete: (schedule: CodeSchedule) => void;
  readonly adding: boolean;
  /** The schedule whose delete is in flight. */
  readonly busyId: string | null;
}

const isEmpty = (data: CodeSchedules): boolean => data.schedules.length === 0 && data.runs.length === 0;

function AddForm(props: Pick<SchedulesViewProps, 'onAdd' | 'adding'>) {
  const t = useCopy();
  const [prompt, setPrompt] = useState('');
  const [cron, setCron] = useState('0 9 * * 1-5');
  const [mode, setMode] = useState<CodeScheduleMode>('plan');
  const ready = prompt.trim() !== '' && cron.trim().split(/\s+/).length === 5;
  return (
    <Stack gap="2">
      <TextArea
        id="schedule-prompt"
        label={t('code.unattended.schedules.prompt')}
        description={t('code.unattended.schedules.promptHelp')}
        value={prompt}
        onChange={setPrompt}
        rows={3}
      />
      <TextField
        id="schedule-cron"
        label={t('code.unattended.schedules.cron')}
        description={t('code.unattended.schedules.cronHelp')}
        value={cron}
        onChange={setCron}
      />
      <Select<CodeScheduleMode>
        id="schedule-mode"
        label={t('code.unattended.schedules.mode')}
        value={mode}
        onChange={setMode}
        options={CODE_SCHEDULE_MODES.map((value) => ({ value, label: t(`code.together.mode.${value}`) }))}
      />
      <div>
        <Button
          icon="plus"
          disabled={!ready}
          loading={props.adding}
          onClick={() => {
            props.onAdd({ prompt: prompt.trim(), cron: cron.trim(), mode });
            setPrompt('');
          }}
        >
          {t('code.unattended.schedules.add')}
        </Button>
      </div>
    </Stack>
  );
}

function when(t: ReturnType<typeof useCopy>, schedule: CodeSchedule): string {
  const hours = schedule.businessHours;
  return [
    schedule.cron,
    t(`code.together.mode.${schedule.mode}`),
    ...(hours === null
      ? []
      : [
          t('code.unattended.schedules.hours', {
            days: hours.days.join(','),
            from: String(hours.fromHour),
            to: String(hours.toHour),
          }),
        ]),
  ].join(' · ');
}

export function SchedulesView(props: SchedulesViewProps) {
  const t = useCopy();
  return (
    <ScrollArea label={t('code.unattended.schedules.label')} focusable>
      <Stack gap="4">
        <Text tone="muted">{t('code.unattended.schedules.intro')}</Text>
        <AddForm onAdd={props.onAdd} adding={props.adding} />
        <StateView
          state={props.state}
          label={t('code.unattended.schedules.regionLabel')}
          isEmpty={isEmpty}
          empty={{
            icon: 'calendar',
            title: t('code.unattended.schedules.emptyTitle'),
            description: t('code.unattended.schedules.emptyDescription'),
          }}
          errorTitle={t('code.unattended.schedules.errorTitle')}
        >
          {(data) => (
            <Stack gap="4">
              <SettingsSection id="code-schedules-list" title={t('code.unattended.schedules.label')}>
                <RowList label={t('code.unattended.schedules.label')} isEmpty={data.schedules.length === 0}>
                  {data.schedules.map((schedule) => (
                    <ListRow
                      key={schedule.id}
                      title={schedule.prompt}
                      description={when(t, schedule)}
                      {...(schedule.kind === 'dependency_watch'
                        ? { leading: <Badge>{t('code.unattended.schedules.watch')}</Badge> }
                        : {})}
                      meta={[
                        {
                          id: 'runs',
                          label: t(`code.unattended.schedules.runs.${pluralForm(schedule.runs)}`, {
                            count: schedule.runs,
                          }),
                        },
                        schedule.lastSlotAt === null
                          ? { id: 'last', label: t('code.unattended.schedules.never') }
                          : { id: 'last', label: t('code.unattended.schedules.lastSlot'), time: schedule.lastSlotAt },
                      ]}
                      trailing={
                        <Button
                          size="sm"
                          variant="ghost"
                          icon="trash"
                          loading={props.busyId === schedule.id}
                          onClick={() => {
                            props.onDelete(schedule);
                          }}
                        >
                          {t('code.unattended.schedules.delete')}
                        </Button>
                      }
                    />
                  ))}
                </RowList>
              </SettingsSection>
              <SettingsSection id="code-schedules-runs" title={t('code.unattended.schedules.runsTitle')}>
                <RowList label={t('code.unattended.schedules.runsTitle')} isEmpty={data.runs.length === 0}>
                  {data.runs.map((run) => (
                    <ListRow
                      key={run.id}
                      title={
                        data.schedules.find((schedule) => schedule.id === run.scheduleId)?.prompt ?? run.scheduleId
                      }
                      {...(run.sessionId === null
                        ? {}
                        : { description: t('code.unattended.schedules.session', { id: run.sessionId.slice(0, 8) }) })}
                      meta={[{ id: 'ran', label: t('code.unattended.schedules.ranAt'), time: run.firedAt }]}
                    />
                  ))}
                </RowList>
                {data.runs.length === 0 ? <Text tone="muted">{t('code.unattended.schedules.noRuns')}</Text> : null}
              </SettingsSection>
            </Stack>
          )}
        </StateView>
      </Stack>
    </ScrollArea>
  );
}
