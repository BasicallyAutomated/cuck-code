/**
 * Lab › Models › Routing mode (A2.39): per project, whether the router assigns every subagent a ladder entry (on) or
 * the agent picks one from the list (off). A session may set its own (the API's `session` scope); otherwise it follows
 * its project, and a project with nothing set is on.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import type {
  DecisionRole,
  ModelCapability,
  RoutingModeValue,
  RoutingModeView,
  SetDecisionModelRequest,
  SetRouterModelRequest,
} from '../../../api/contract/index.ts';
import { allCodeProjects } from '../../../app/code/projects.ts';
import { useServices } from '../../../app/services.ts';
import { toApiErrorBody, toAsyncState } from '../../../app/shell/index.ts';
import { t as tPlain, useCopy, type CopyText } from '../../../copy/index.ts';
import { Heading, RadioGroup, Select, Slider, Stack, StateView, Text, useToast } from '@cuckcode/ui';

const MODES: readonly RoutingModeValue[] = ['on', 'off'];
/** The router model answers in words: never a decision, embedding or rerank model. */
const NOT_ROUTER: readonly ModelCapability[] = ['decision', 'embeddings', 'rerank'];

/** The confidence a decision model must reach: dragged locally, saved once when the drag ends. */
function ThresholdSlider(props: {
  readonly label: CopyText;
  readonly saved: number;
  readonly onCommit: (value: number) => void;
}) {
  const [value, setValue] = useState(props.saved);
  return (
    <Slider
      label={props.label}
      value={value}
      onChange={setValue}
      onCommit={props.onCommit}
      min={0.5}
      max={0.99}
      step={0.01}
      format={{ kind: 'percent' }}
    />
  );
}

export function RoutingModeSection() {
  const t = useCopy();
  const { api } = useServices();
  const toast = useToast();
  const client = useQueryClient();
  const projects = useQuery({
    queryKey: ['models', 'routing', 'projects'],
    queryFn: ({ signal }) => allCodeProjects(api, signal),
  });
  const [picked, setPicked] = useState<string | null>(null);
  const projectId = picked ?? projects.data?.data[0]?.id ?? null;
  const modeKey = ['models', 'routing', 'mode', projectId] as const;
  const mode = useQuery({
    queryKey: modeKey,
    queryFn: ({ signal }) => api.getRoutingMode({ projectId: projectId ?? '' }, { signal }),
    enabled: projectId !== null,
  });
  const save = useMutation({
    mutationFn: (value: RoutingModeValue) => api.setRoutingMode({ scope: 'project', id: projectId ?? '', mode: value }),
    onSuccess: (view: RoutingModeView) => {
      client.setQueryData(modeKey, view);
    },
    onError: (error) => {
      toast.show({
        title: tPlain('aiAccounts.models.routing.saveFailed'),
        description: tPlain(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
  });
  const catalogue = useQuery({
    queryKey: ['models', 'catalogue'],
    queryFn: ({ signal }) => api.listModelCatalogue({ signal }),
  });
  const saveRouter = useMutation({
    mutationFn: (body: SetRouterModelRequest) => api.setRouterModel(body),
    onSuccess: (view: RoutingModeView) => {
      client.setQueryData(modeKey, view);
    },
    onError: (error) => {
      toast.show({
        title: tPlain('aiAccounts.models.routing.saveFailed'),
        description: tPlain(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
  });
  const saveDecision = useMutation({
    mutationFn: (body: SetDecisionModelRequest) => api.setDecisionModel(body),
    onSuccess: (view: RoutingModeView) => {
      client.setQueryData(modeKey, view);
    },
    onError: (error) => {
      toast.show({
        title: tPlain('aiAccounts.models.routing.saveFailed'),
        description: tPlain(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
  });
  const allModels = catalogue.data?.models ?? [];
  const decisionModels = allModels.filter((model) => model.capabilities.includes('decision'));
  const models = allModels.filter((model) => !NOT_ROUTER.some((kind) => model.capabilities.includes(kind)));
  const nameOf = (id: string | null): string => models.find((model) => model.id === id)?.displayName ?? id ?? '';
  const modelOptions = (first: CopyText) => [
    { value: '', label: first },
    ...models.map((model) => ({
      value: model.id,
      label: t('aiAccounts.models.ladder.text', { value: model.displayName }),
    })),
  ];
  const { refetch: refetchProjects } = projects;
  const { refetch: refetchMode } = mode;
  const retryProjects = useCallback(() => {
    void refetchProjects();
  }, [refetchProjects]);
  const retryMode = useCallback(() => {
    void refetchMode();
  }, [refetchMode]);
  const label = (value: RoutingModeValue) =>
    value === 'on' ? t('aiAccounts.models.routing.on') : t('aiAccounts.models.routing.off');

  return (
    <Stack gap="3">
      <Heading level={3} size="md">
        {t('aiAccounts.models.routing.title')}
      </Heading>
      <Text size="sm" tone="muted">
        {t('aiAccounts.models.routing.description')}
      </Text>
      <StateView
        state={toAsyncState({ status: projects.status, data: projects.data, error: projects.error }, retryProjects)}
        label={t('aiAccounts.models.routing.title')}
        isEmpty={(page) => page.data.length === 0}
        empty={{ icon: 'routeLab', title: t('aiAccounts.models.routing.noProjects') }}
        errorTitle={t('aiAccounts.models.routing.errorTitle')}
      >
        {(page) => (
          <Stack gap="3">
            <Select
              label={t('aiAccounts.models.routing.project')}
              value={projectId ?? ''}
              options={page.data.map((project) => ({
                value: project.id,
                label: t('aiAccounts.models.ladder.text', { value: project.name }),
              }))}
              onChange={setPicked}
            />
            <StateView
              state={toAsyncState({ status: mode.status, data: mode.data, error: mode.error }, retryMode)}
              label={t('aiAccounts.models.routing.mode')}
              errorTitle={t('aiAccounts.models.routing.errorTitle')}
            >
              {(view: RoutingModeView) => (
                <Stack gap="2">
                  <RadioGroup
                    label={t('aiAccounts.models.routing.mode')}
                    value={view.project ?? view.effective}
                    options={MODES.map((value) => ({
                      value,
                      label: label(value),
                      description:
                        value === 'on'
                          ? t('aiAccounts.models.routing.onDescription')
                          : t('aiAccounts.models.routing.offDescription'),
                    }))}
                    onChange={(value) => {
                      if (!save.isPending) save.mutate(value);
                    }}
                  />
                  <Select
                    label={t('aiAccounts.models.routing.routerModelApp')}
                    description={t('aiAccounts.models.routing.routerModelHelp')}
                    value={view.routerModel.org ?? ''}
                    options={modelOptions(t('aiAccounts.models.routing.routerModelDefault'))}
                    onChange={(value) => {
                      if (!saveRouter.isPending)
                        saveRouter.mutate({ scope: 'org', modelId: value === '' ? null : value });
                    }}
                  />
                  <Select
                    label={t('aiAccounts.models.routing.routerModelProject')}
                    value={view.routerModel.project ?? ''}
                    options={modelOptions(t('aiAccounts.models.routing.routerModelInherit'))}
                    onChange={(value) => {
                      if (!saveRouter.isPending)
                        saveRouter.mutate({
                          scope: 'project',
                          id: projectId ?? '',
                          modelId: value === '' ? null : value,
                        });
                    }}
                  />
                  <Text size="sm" tone="muted">
                    {view.routerModel.effective === null
                      ? t('aiAccounts.models.routing.routerModelRunsDefault')
                      : t('aiAccounts.models.routing.routerModelRuns', { model: nameOf(view.routerModel.effective) })}
                  </Text>
                  {(['router', 'reviewer'] as const satisfies readonly DecisionRole[]).map((role) => (
                    <Stack key={role} gap="2">
                      <Select
                        label={t(`aiAccounts.models.routing.decision.${role}`)}
                        description={t(`aiAccounts.models.routing.decision.${role}Help`)}
                        value={view.decision[role].modelId ?? ''}
                        options={[
                          { value: '', label: t('aiAccounts.models.routing.decision.none') },
                          ...decisionModels.map((model) => ({
                            value: model.id,
                            label: t('aiAccounts.models.ladder.text', { value: model.displayName }),
                          })),
                        ]}
                        onChange={(value) => {
                          if (!saveDecision.isPending)
                            saveDecision.mutate({ role, modelId: value === '' ? null : value });
                        }}
                      />
                      {view.decision[role].modelId === null ? null : (
                        <ThresholdSlider
                          label={t('aiAccounts.models.routing.decision.threshold')}
                          saved={view.decision[role].threshold}
                          onCommit={(threshold) => {
                            saveDecision.mutate({ role, modelId: view.decision[role].modelId, threshold });
                          }}
                        />
                      )}
                    </Stack>
                  ))}
                  <Text size="sm" tone="muted">
                    {view.project === null
                      ? t('aiAccounts.models.routing.defaulted')
                      : t('aiAccounts.models.routing.effective', { mode: label(view.effective) })}
                  </Text>
                </Stack>
              )}
            </StateView>
          </Stack>
        )}
      </StateView>
    </Stack>
  );
}
