/**
 * Lab › Models › Learned routing (A4b.10): beside the chains, each ladder entry's success rate per task kind (from task
 * outcomes, one vote per task), where the next task of each kind starts, and the models held off the ladder. A kind
 * with no tasks shows no rate at all, never 0%. Cost only reaches someone who manages the organisation.
 */
import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { RoutingStats, RoutingStatsCell } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Heading, ListRow, RowList, Stack, StateView, Text, formatValue, type MetaItem } from '@cuckcode/ui';

const ROUTING_STATS_KEY = ['models', 'routing-stats'] as const;

const percent = (value: number): string => formatValue(value, { kind: 'percent' });

export function LearnedRoutingSection({ nameOf }: { readonly nameOf: (modelId: string) => string }) {
  const t = useCopy();
  const { api } = useServices();
  const stats = useQuery({
    queryKey: ROUTING_STATS_KEY,
    queryFn: ({ signal }) => api.getRoutingStats({}, { signal }),
  });
  const { refetch } = stats;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);

  const meta = (cell: RoutingStatsCell): MetaItem[] => [
    { id: 'rate', label: t('lab.evaluations.learned.rate', { rate: percent(cell.rate), tasks: cell.tasks }) },
    ...(cell.costUsd === null
      ? []
      : [
          {
            id: 'cost',
            label: t('lab.evaluations.learned.cost', {
              cost: formatValue(cell.costUsd, { kind: 'currency', currency: 'USD' }),
            }),
          },
        ]),
    ...(cell.unpricedTasks > 0
      ? [{ id: 'unpriced', label: t('lab.evaluations.learned.unpriced', { count: cell.unpricedTasks }) }]
      : []),
  ];

  return (
    <Stack gap="3">
      <Heading level={3} size="md">
        {t('lab.evaluations.learned.title')}
      </Heading>
      <Text size="sm" tone="muted">
        {t('lab.evaluations.learned.description')}
      </Text>
      <StateView
        state={toAsyncState({ status: stats.status, data: stats.data, error: stats.error }, retry)}
        label={t('lab.evaluations.learned.regionLabel')}
        isEmpty={(data: RoutingStats) => data.cells.length === 0 && data.held.length === 0}
        empty={{
          icon: 'routeLab',
          title: t('lab.evaluations.learned.empty.title'),
          description: t('lab.evaluations.learned.empty.description'),
        }}
        errorTitle={t('lab.evaluations.learned.errorTitle')}
      >
        {(data) => (
          <Stack gap="4">
            <RowList label={t('lab.evaluations.learned.title')}>
              {data.cells.map((cell) => (
                <ListRow
                  key={`${cell.subject}:${cell.taskKind}`}
                  title={cell.entryId ?? cell.modelId}
                  titleMono
                  description={t('lab.evaluations.learned.kindOn', {
                    kind: cell.taskKind,
                    model: nameOf(cell.modelId),
                  })}
                  meta={meta(cell)}
                />
              ))}
            </RowList>
            <Heading level={4} size="sm">
              {t('lab.evaluations.learned.starts')}
            </Heading>
            <Text size="sm" tone="muted">
              {t('lab.evaluations.learned.bar', { threshold: percent(data.threshold), count: data.minTasks })}
            </Text>
            <RowList label={t('lab.evaluations.learned.starts')}>
              {data.starts.map((start) => (
                <ListRow
                  key={start.taskKind}
                  title={
                    start.entryId === null
                      ? t('lab.evaluations.learned.noStart', { kind: start.taskKind })
                      : t('lab.evaluations.learned.startsAt', { kind: start.taskKind, entry: start.entryId })
                  }
                />
              ))}
            </RowList>
            {data.held.length > 0 ? (
              <Text size="sm" tone="warning">
                {t('lab.evaluations.learned.held', { models: data.held.map(nameOf).join(', ') })}
              </Text>
            ) : null}
          </Stack>
        )}
      </StateView>
    </Stack>
  );
}
