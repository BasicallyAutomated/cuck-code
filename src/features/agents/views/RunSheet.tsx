/** A run's details in a Sheet (`?run=<id>`): its status and progress, the task, its steps, the result or why it stopped. */
import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { AgentRun, AgentRunStatus } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { toAsyncState } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import {
  ActionBar,
  Callout,
  Heading,
  Sheet,
  Stack,
  StateView,
  StatusLine,
  StepList,
  Text,
  type ActionSpec,
  type StatusSpec,
  type Tone,
} from '@cuckcode/ui';
import { runQuery } from '../queries.ts';
import { errorText } from '../status.ts';

const RUN_TONE: Readonly<Record<AgentRunStatus, Tone>> = {
  queued: 'neutral',
  running: 'accent',
  succeeded: 'success',
  failed: 'danger',
  cancelled: 'neutral',
};

export interface RunSheetProps {
  readonly runId: string;
  readonly onClose: () => void;
  readonly actionsOf: (run: AgentRun) => readonly ActionSpec[];
}

export function RunSheet({ runId, onClose, actionsOf }: RunSheetProps) {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery(runQuery(api, runId));
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const run = query.data;

  const status = (value: AgentRun): StatusSpec => ({
    tone: RUN_TONE[value.status],
    label: t(`ui.run.status.${value.status}`),
    ...(value.status === 'queued'
      ? { progress: null }
      : value.status === 'running'
        ? { progress: value.progress }
        : {}),
  });

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={run === undefined ? t('agents.runs.sheet.regionLabel') : t('agents.data', { value: run.title })}
    >
      <StateView
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('agents.runs.sheet.regionLabel')}
        errorTitle={t('agents.runs.sheet.errorTitle')}
      >
        {(data) => {
          const actions = actionsOf(data);
          return (
            <Stack gap="5">
              <StatusLine status={status(data)} />
              <Stack gap="1">
                <Heading level={3} size="sm">
                  {t('agents.runs.sheet.prompt')}
                </Heading>
                <Text size="sm">{data.prompt}</Text>
              </Stack>
              <StepList
                label={t('agents.runs.sheet.steps')}
                steps={data.steps.map((step) => ({
                  id: step.id,
                  title: step.title,
                  status: step.status,
                  ...((step.finishedAt ?? step.startedAt) === null
                    ? {}
                    : { time: step.finishedAt ?? step.startedAt ?? '' }),
                }))}
              />
              {data.result === null ? null : (
                <Stack gap="1">
                  <Heading level={3} size="sm">
                    {t('agents.runs.sheet.result')}
                  </Heading>
                  <Text size="sm">{data.result.summary}</Text>
                </Stack>
              )}
              {data.error === null ? null : (
                <Callout tone="danger" title={t('agents.runs.sheet.failed')}>
                  {errorText(data.error)}
                </Callout>
              )}
              {actions.length === 0 ? null : (
                <ActionBar label={t('agents.runs.actionsLabel', { name: data.title })} actions={actions} />
              )}
            </Stack>
          );
        }}
      </StateView>
    </Sheet>
  );
}
