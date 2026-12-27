/**
 * Runs: background agent runs, newest first, as RunCards (status, progress, the current step, the result), followed
 * live while any is unfinished; "New run" starts one (NewRunDialog); a card opens its details (RunSheet, `?run=`).
 * When a run ends the server adds a notification (the notification center), so the user can be elsewhere.
 */
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useCallback } from 'react';
import { useNavigate } from 'react-router';
import type { AgentRun, AgentRunList } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { toAsyncState } from '../../../app/shell/index.ts';
import { useUrlOverlay } from '../../../app/url-overlay.ts';
import { useCopy } from '../../../copy/index.ts';
import { Button, Grid, Inline, RunCard, Stack, StateView, type ActionSpec } from '@cuckcode/ui';
import { conversationPath } from '../links.ts';
import { useRunsHeaderOwnsNew } from '../runs-header.ts';
import { AGENTS_DETAIL_PARAMS } from '../params.ts';
import { runsQuery } from '../queries.ts';
import { errorText } from '../status.ts';
import { useCancelRun } from './run-actions.ts';
import { useCreateDialog } from '../use-create-dialog.ts';

// Dialogs and sheets load when first opened: the list is what the view shows first.
const NewRunDialog = lazy(() => import('./NewRunDialog.tsx').then((module) => ({ default: module.NewRunDialog })));
const RunSheet = lazy(() => import('./RunSheet.tsx').then((module) => ({ default: module.RunSheet })));

const isActive = (run: AgentRun): boolean => run.status === 'queued' || run.status === 'running';

export function RunsView() {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery(runsQuery(api));
  const sheet = useUrlOverlay(AGENTS_DETAIL_PARAMS.run);
  const [creating, setCreating] = useCreateDialog();
  const headerOwnsNew = useRunsHeaderOwnsNew();
  const cancel = useCancelRun();
  const navigate = useNavigate();
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);

  const actionsOf = (run: AgentRun): ActionSpec[] => {
    const actions: ActionSpec[] = [];
    if (isActive(run)) {
      actions.push({
        id: 'cancel',
        label: t('agents.runs.cancel'),
        icon: 'stop',
        onSelect: () => {
          cancel.mutate(run);
        },
      });
    }
    const result = run.result === null ? null : conversationPath(run.result.conversationId);
    if (result !== null) {
      actions.push({
        id: 'result',
        label: t('agents.runs.openResult'),
        icon: 'routeChat',
        onSelect: () => {
          void navigate(result);
        },
      });
    }
    return actions;
  };

  return (
    <Stack gap="4">
      {headerOwnsNew ? null : (
        <Inline justify="end">
          <Button
            variant="primary"
            icon="plus"
            onClick={() => {
              setCreating(true);
            }}
          >
            {t('agents.runs.newRun')}
          </Button>
        </Inline>
      )}
      <StateView
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('agents.runs.regionLabel')}
        isEmpty={(data: AgentRunList) => data.runs.length === 0}
        empty={{ icon: 'run', title: t('agents.runs.empty.title'), description: t('agents.runs.empty.description') }}
        errorTitle={t('agents.runs.errorTitle')}
      >
        {(data) => (
          <Grid as="ul" minColumn="md" gap="4" aria-label={t('agents.runs.listLabel')}>
            {data.runs.map((run) => {
              const actions = actionsOf(run);
              const current = run.steps.find((step) => step.status === 'running');
              return (
                <RunCard
                  key={run.id}
                  as="li"
                  title={run.title}
                  status={run.status}
                  progress={run.progress}
                  createdAt={run.createdAt}
                  finishedAt={run.finishedAt}
                  {...(current === undefined ? {} : { currentStep: current.title })}
                  {...(run.result === null ? {} : { summary: run.result.summary })}
                  {...(run.error === null ? {} : { error: errorText(run.error) })}
                  onOpen={() => {
                    sheet.open(run.id);
                  }}
                  openLabel={t('agents.common.details')}
                  {...(actions.length === 0
                    ? {}
                    : { actions, actionsLabel: t('agents.runs.actionsLabel', { name: run.title }) })}
                />
              );
            })}
          </Grid>
        )}
      </StateView>
      {creating ? (
        <Suspense fallback={null}>
          <NewRunDialog open onOpenChange={setCreating} />
        </Suspense>
      ) : null}
      {sheet.value === null ? null : (
        <Suspense fallback={null}>
          <RunSheet runId={sheet.value} onClose={sheet.close} actionsOf={actionsOf} />
        </Suspense>
      )}
    </Stack>
  );
}
