/**
 * Lab › Models › Evaluations (A4b.10): the standard suite, each evaluated model's standing (trusted, or held below the
 * trusted score until a manager accepts it) and the newest runs with each task's pass or fail. "Run now" queues the
 * suite for every model; the models that moved in the chains or the ladder are offered beside the chains
 * (./EvaluateChangedOffer.tsx). A save runs it by itself only when the server's EVALUATIONS_AUTO_RUN is on.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import type {
  EvaluatedModel,
  EvaluationRun,
  EvaluationTrigger,
  ModelEvaluations,
} from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody, toAsyncState } from '../../../../app/shell/index.ts';
import { t as tPlain, useCopy, type PlainCopyKey } from '../../../../copy/index.ts';
import {
  Badge,
  Button,
  Heading,
  Inline,
  ListRow,
  RowList,
  Stack,
  StateView,
  Text,
  formatValue,
  useToast,
  type MetaItem,
} from '@cuckcode/ui';
import { EVALUATIONS_KEY } from './evaluationsKey.ts';

const TRIGGER_KEY: Readonly<Record<EvaluationTrigger, PlainCopyKey>> = {
  'chain-changed': 'lab.evaluations.trigger.chainChanged',
  'ladder-changed': 'lab.evaluations.trigger.ladderChanged',
  'catalogue-changed': 'lab.evaluations.trigger.catalogueChanged',
  'new-model': 'lab.evaluations.trigger.newModel',
  manual: 'lab.evaluations.trigger.manual',
};

const percent = (value: number): string => formatValue(value, { kind: 'percent' });

export function EvaluationsSection({ nameOf }: { readonly nameOf: (modelId: string) => string }) {
  const t = useCopy();
  const { api } = useServices();
  const toast = useToast();
  const client = useQueryClient();
  const evaluations = useQuery({
    queryKey: EVALUATIONS_KEY,
    queryFn: ({ signal }) => api.listModelEvaluations({ signal }),
  });
  const failed = (title: PlainCopyKey) => (error: unknown) => {
    toast.show({
      title: tPlain(title),
      description: tPlain(`errors.code.${toApiErrorBody(error).code}`),
      tone: 'danger',
    });
  };
  const store = (next: ModelEvaluations) => {
    client.setQueryData(EVALUATIONS_KEY, next);
  };
  const run = useMutation({
    mutationFn: () => api.runModelEvaluations({}),
    onSuccess: (next) => {
      store(next);
      toast.show({ title: tPlain('lab.evaluations.runQueued'), tone: 'success' });
    },
    onError: failed('lab.evaluations.runFailed'),
  });
  const accept = useMutation({
    mutationFn: (modelId: string) => api.acceptEvaluatedModel({ modelId }),
    onSuccess: (next) => {
      store(next);
      void client.invalidateQueries({ queryKey: ['models', 'routing-stats'] });
      toast.show({ title: tPlain('lab.evaluations.accepted'), tone: 'success' });
    },
    onError: failed('lab.evaluations.acceptFailed'),
  });
  const { refetch } = evaluations;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);

  const modelMeta = (model: EvaluatedModel): MetaItem[] => [
    { id: 'score', label: t('lab.evaluations.score', { score: percent(model.score) }) },
    {
      id: 'baseline',
      label:
        model.baseline === null
          ? t('lab.evaluations.floor', { score: percent(evaluations.data?.floor ?? 0) })
          : t('lab.evaluations.baseline', { score: percent(model.baseline) }),
    },
    ...(model.status === 'held' ? [{ id: 'held', label: t('lab.evaluations.heldNote') }] : []),
    ...(model.accepted ? [{ id: 'accepted', label: t('lab.evaluations.acceptedByPerson') }] : []),
  ];
  const runMeta = (row: EvaluationRun): MetaItem[] => [
    { id: 'trigger', label: t(TRIGGER_KEY[row.trigger]) },
    { id: 'passed', label: t('lab.evaluations.passed', { passed: row.passed, total: row.total }) },
    { id: 'at', label: t(`lab.evaluations.runState.${row.state}`), time: row.startedAt },
  ];
  /** The failed tasks as a ListRow `description`, or nothing when every task passed. */
  const failedTasks = (row: EvaluationRun): { readonly description?: string } => {
    const ids = row.results.filter((result) => !result.passed).map((result) => result.taskId);
    return ids.length === 0 ? {} : { description: t('lab.evaluations.failedTasks', { tasks: ids.join(', ') }) };
  };

  return (
    <Stack gap="3">
      <Inline justify="between" align="center" wrap>
        <Heading level={3} size="md">
          {t('lab.evaluations.title')}
        </Heading>
        {evaluations.data?.canManage === true ? (
          <Button
            size="sm"
            variant="secondary"
            disabled={run.isPending}
            onClick={() => {
              run.mutate();
            }}
          >
            {t('lab.evaluations.runAll')}
          </Button>
        ) : null}
      </Inline>
      <Text size="sm" tone="muted">
        {t('lab.evaluations.description')}
      </Text>
      <StateView
        state={toAsyncState({ status: evaluations.status, data: evaluations.data, error: evaluations.error }, retry)}
        label={t('lab.evaluations.regionLabel')}
        isEmpty={(data: ModelEvaluations) => data.models.length === 0 && data.runs.length === 0}
        empty={{
          icon: 'test',
          title: t('lab.evaluations.empty.title'),
          description: t('lab.evaluations.empty.description'),
        }}
        errorTitle={t('lab.evaluations.errorTitle')}
      >
        {(data) => (
          <Stack gap="4">
            <Text size="sm" tone="muted">
              {t('lab.evaluations.suite', { version: data.suiteVersion, count: data.tasks.length })}
            </Text>
            <RowList label={t('lab.evaluations.title')}>
              {data.models.map((model) => (
                <ListRow
                  key={model.modelId}
                  title={t('lab.evaluations.modelTitle', { model: nameOf(model.modelId), id: model.modelId })}
                  meta={modelMeta(model)}
                  badges={
                    <Badge tone={model.status === 'held' ? 'warning' : 'success'}>
                      {t(`lab.evaluations.status.${model.status}`)}
                    </Badge>
                  }
                  trailing={
                    model.status === 'held' && data.canManage ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={accept.isPending}
                        onClick={() => {
                          accept.mutate(model.modelId);
                        }}
                      >
                        {t('lab.evaluations.accept')}
                      </Button>
                    ) : undefined
                  }
                />
              ))}
            </RowList>
            <Heading level={4} size="sm">
              {t('lab.evaluations.runs')}
            </Heading>
            <RowList label={t('lab.evaluations.runs')}>
              {data.runs.map((row) => (
                <ListRow
                  key={row.id}
                  title={t('lab.evaluations.modelTitle', { model: nameOf(row.modelId), id: row.modelId })}
                  {...failedTasks(row)}
                  meta={runMeta(row)}
                  badges={
                    <Badge tone={row.state === 'failed' ? 'danger' : row.verdict === 'held' ? 'warning' : 'neutral'}>
                      {row.verdict === null
                        ? t(`lab.evaluations.runState.${row.state}`)
                        : t(`lab.evaluations.status.${row.verdict}`)}
                    </Badge>
                  }
                />
              ))}
            </RowList>
          </Stack>
        )}
      </StateView>
    </Stack>
  );
}
