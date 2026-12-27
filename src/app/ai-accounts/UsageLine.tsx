/** One account's usage meter: measured use in its window, the last limit it hit, and (always) that no quota is published. */
import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { Id } from '../../api/contract/index.ts';
import { useServices } from '../services.ts';
import { toAsyncState } from '../shell/index.ts';
import { useCopy } from '../../copy/index.ts';
import { Stack, StateView, Text } from '@cuckcode/ui';
import { aiUsageQuery } from './queries.ts';

export function UsageLine({ accountId }: { readonly accountId: Id }) {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery(aiUsageQuery(api, accountId));
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <StateView
      state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
      label={t('aiAccounts.usage.title')}
      errorTitle={t('aiAccounts.usage.errorTitle')}
    >
      {(usage) => {
        const window = t(`aiAccounts.accounts.windows.${usage.budget?.window ?? 'month'}`);
        return (
          <Stack gap="1">
            <Text>
              {usage.spent === null
                ? t('aiAccounts.usage.spentUnknown', { window })
                : t('aiAccounts.usage.spent', { window, amount: usage.spent.toFixed(2) })}
            </Text>
            <Text size="sm" tone="muted">
              {t('aiAccounts.usage.requests', { count: String(usage.requests) })}
              {usage.unpricedRequests === 0
                ? ''
                : `, ${t('aiAccounts.usage.unpriced', { count: String(usage.unpricedRequests) })}`}
            </Text>
            <Text size="sm" tone="muted">
              {usage.lastLimit === null
                ? t('aiAccounts.usage.noLimit')
                : t('aiAccounts.usage.lastLimit', {
                    reason: t(`aiAccounts.accounts.reason.${usage.lastLimit.reason}`),
                    time: new Date(usage.lastLimit.at).toLocaleString(),
                  })}
            </Text>
            <Text size="sm" tone="muted">
              {t('aiAccounts.usage.noQuota')}
            </Text>
          </Stack>
        );
      }}
    </StateView>
  );
}
