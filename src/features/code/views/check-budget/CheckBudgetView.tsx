/**
 * The check budget's data (A2b.16): the open project's budget from `getCheckBudget`, a level's preset and switches
 * through `setCheckBudgetLevel`, and a suggestion's answer through `decideCheckSuggestion`. Server-hosted projects
 * only. Registered by ./panel.ts.
 *
 * A level is set for the project, the open session (its tasks read it first) or one of the project's workflows (the
 * most specific): the scope control picks which, and the page shows the budget as that scope's tasks see it.
 */
import { ScrollArea, SegmentedControl, Select, Stack, StateView, Text } from '@cuckcode/ui';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import type {
  CheckBudgetLevelView,
  CheckBudgetQuery,
  CheckBudgetView as BudgetData,
  CheckPreset,
  CheckScope,
} from '../../../../api/contract/index.ts';
import { toAsyncState } from '../../../../app/shell/index.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import { selectSession, useAgentSelector, useWorkspace } from '../../state/workspace.ts';
import { workflowsKey } from '../workflows/keys.ts';
import { CheckBudget } from './CheckBudget.tsx';
import { useCheckBudget, useDecideCheckSuggestion, useSetCheckBudgetLevel } from './use-check-budget.ts';

/** The open project's check budget (the bottom panel). */
export function CheckBudgetView() {
  const { project, agent } = useWorkspace();
  const session = useAgentSelector(agent, selectSession);
  return <CheckBudgetPanel projectId={project.id} sessionId={session?.toolHost === 'server' ? session.id : null} />;
}

/** Nothing measured and nothing set: the default switches still apply, and the empty state offers the presets. */
const isEmpty = (data: BudgetData): boolean =>
  data.spend.every((entry) => !entry.measured && entry.runs === 0) &&
  data.levels.project === null &&
  data.levels.session === null &&
  data.levels.workflow === null &&
  data.suggestions.length === 0;

const PRESETS: readonly CheckPreset[] = ['full', 'balanced', 'conservative'];

/** The scope's query: the session's or the workflow's id, none for the project. */
function queryOf(scope: CheckScope, scopeId: string | null): CheckBudgetQuery {
  if (scopeId === null) return {};
  if (scope === 'session') return { sessionId: scopeId };
  if (scope === 'workflow') return { workflowId: scopeId };
  return {};
}

function ScopePicker(props: {
  readonly projectId: string;
  readonly scope: CheckScope;
  readonly hasSession: boolean;
  readonly workflowId: string | null;
  readonly onScope: (scope: CheckScope) => void;
  readonly onWorkflow: (workflowId: string) => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const workflows = useQuery({
    queryKey: workflowsKey(props.projectId),
    queryFn: ({ signal }) => api.listCodeWorkflows(props.projectId, { signal }),
    enabled: props.scope === 'workflow',
  });
  const scopes: readonly CheckScope[] = props.hasSession ? ['project', 'session', 'workflow'] : ['project', 'workflow'];
  const list = workflows.data?.workflows ?? [];
  return (
    <Stack gap="2" data-ui="check-scope">
      <SegmentedControl
        label={t('checkBudget.scope.label')}
        value={props.scope}
        options={scopes.map((scope) => ({ value: scope, label: t(`checkBudget.scope.${scope}`) }))}
        onChange={props.onScope}
      />
      {props.scope !== 'workflow' ? null : list.length === 0 ? (
        workflows.isSuccess ? (
          <Text size="sm" tone="muted">
            {t('checkBudget.scope.noWorkflows')}
          </Text>
        ) : null
      ) : (
        <Select
          label={t('checkBudget.scope.workflowPick')}
          value={props.workflowId ?? ''}
          options={[
            ...(props.workflowId === null ? [{ value: '', label: t('checkBudget.scope.workflowPick') }] : []),
            ...list.map((workflow) => ({
              value: workflow.id,
              label: t('checkBudget.verbatim', { text: workflow.name }),
            })),
          ]}
          onChange={(value) => {
            if (value !== '') props.onWorkflow(value);
          }}
        />
      )}
    </Stack>
  );
}

export function CheckBudgetPanel({
  projectId,
  sessionId = null,
}: {
  readonly projectId: string;
  readonly sessionId?: string | null;
}) {
  const t = useCopy();
  const [picked, setScope] = useState<CheckScope>('project');
  const [workflowId, setWorkflow] = useState<string | null>(null);
  // The session scope without an open session, or the workflow scope with none picked yet, shows the project's.
  const scope: CheckScope = picked === 'session' && sessionId === null ? 'project' : picked;
  const scopeId = scope === 'session' ? sessionId : scope === 'workflow' ? workflowId : null;
  const writes: CheckScope = scopeId === null ? 'project' : scope;
  const query = useCheckBudget(projectId, queryOf(writes, scopeId));
  const set = useSetCheckBudgetLevel(projectId);
  const decide = useDecideCheckSuggestion(projectId);
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const write = (preset: CheckPreset | null, switches: CheckBudgetLevelView['switches']): void => {
    set.mutate(
      writes === 'project' || scopeId === null
        ? { scope: 'project', preset, switches }
        : { scope: writes, scopeId, preset, switches },
    );
  };
  const state = toAsyncState({ status: query.status, data: query.data, error: query.error }, retry);
  return (
    <ScrollArea label={t('checkBudget.title')} focusable>
      {query.data?.canChange === true ? (
        <ScopePicker
          projectId={projectId}
          scope={scope}
          hasSession={sessionId !== null}
          workflowId={workflowId}
          onScope={setScope}
          onWorkflow={setWorkflow}
        />
      ) : null}
      <StateView
        state={state}
        label={t('checkBudget.regionLabel')}
        isEmpty={isEmpty}
        empty={{
          icon: 'budget',
          title: t('checkBudget.empty.title'),
          description: t('checkBudget.empty.description'),
          action:
            query.data?.canChange === true ? (
              <SegmentedControl
                label={t('checkBudget.preset.label')}
                value={query.data.preset}
                options={PRESETS.map((preset) => ({ value: preset, label: t(`checkBudget.preset.${preset}`) }))}
                onChange={(preset) => {
                  write(preset, {});
                }}
              />
            ) : undefined,
        }}
        errorTitle={t('checkBudget.errorTitle')}
      >
        {(view) => (
          <CheckBudget
            view={view}
            saving={set.isPending}
            deciding={decide.isPending ? decide.variables.kind : null}
            onPreset={(preset) => {
              write(preset, view.levels[writes]?.switches ?? {});
            }}
            onSwitch={(kind, value) => {
              const level = view.levels[writes];
              write(level?.preset ?? null, { ...(level?.switches ?? {}), [kind]: value });
            }}
            onDecide={(kind, decision) => {
              decide.mutate({ kind, body: { decision } });
            }}
          />
        )}
      </StateView>
    </ScrollArea>
  );
}
