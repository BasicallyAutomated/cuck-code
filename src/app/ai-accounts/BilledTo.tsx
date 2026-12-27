/** "Billed to": who pays right now for the person's work (or a project's), and why nothing can when nothing does. */
import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { AiBilledTo, Id } from '../../api/contract/index.ts';
import { useServices } from '../services.ts';
import { toAsyncState } from '../shell/index.ts';
import { useCopy } from '../../copy/index.ts';
import { Heading, Stack, StateView, Text } from '@cuckcode/ui';
import { aiBilledToQuery } from './queries.ts';

export function BilledTo({ projectId }: { readonly projectId?: Id }) {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery(aiBilledToQuery(api, projectId === undefined ? {} : { projectId }));
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const line = (data: AiBilledTo): string => {
    if (data.state === 'unassigned' || data.account === null) {
      return data.state === 'parked'
        ? data.parkedUntil === null
          ? t('aiAccounts.billedTo.parkedUnknown')
          : t('aiAccounts.billedTo.parked', { time: new Date(data.parkedUntil).toLocaleString() })
        : t('aiAccounts.billedTo.unassigned');
    }
    const level = data.poolLevel === null ? '' : t(`aiAccounts.billedTo.levels.${data.poolLevel}`);
    return data.borrowed
      ? t('aiAccounts.billedTo.borrowed', { label: data.account.label, level })
      : t('aiAccounts.billedTo.billing', {
          label: data.account.label,
          level,
          position: String((data.poolPosition ?? 0) + 1),
        });
  };
  return (
    <Stack gap="2">
      <Heading level={3} size="md">
        {t('aiAccounts.billedTo.title')}
      </Heading>
      <StateView
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('aiAccounts.billedTo.title')}
        errorTitle={t('aiAccounts.billedTo.errorTitle')}
      >
        {(data) => <Text>{line(data)}</Text>}
      </StateView>
    </Stack>
  );
}
