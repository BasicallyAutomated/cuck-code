/** The per-account report: spend and calls per account, which projects used each, and the mis-billed flag. */
import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { AccountReport } from '../../api/contract/index.ts';
import { useServices } from '../services.ts';
import { toAsyncState } from '../shell/index.ts';
import { useCopy } from '../../copy/index.ts';
import { Heading, Inline, Link, ListRow, RowList, Stack, StateView, Text, type MetaItem } from '@cuckcode/ui';
import { spendPath } from '../spend/link.ts';
import { aiReportQuery } from './queries.ts';

export function ReportView() {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery(aiReportQuery(api));
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const spending = spendPath();
  return (
    <Stack gap="3">
      <Inline gap="3" wrap justify="between" align="baseline">
        <Heading level={3} size="md">
          {t('aiAccounts.report.title')}
        </Heading>
        {spending === null ? null : (
          <Text size="sm">
            <Link to={spending}>{t('spend.open')}</Link>
          </Text>
        )}
      </Inline>
      <StateView
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('aiAccounts.report.title')}
        isEmpty={(data: AccountReport) => data.accounts.length === 0}
        empty={{
          icon: 'routeAnalytics',
          title: t('aiAccounts.report.empty.title'),
          description: t('aiAccounts.report.empty.description'),
        }}
        errorTitle={t('aiAccounts.report.errorTitle')}
      >
        {(data) => (
          <RowList label={t('aiAccounts.report.title')}>
            {data.accounts.map((row) => {
              const meta: MetaItem[] = [
                { id: 'calls', label: t('aiAccounts.report.calls', { count: String(row.requests) }) },
                {
                  id: 'cost',
                  label:
                    row.costUsd === null
                      ? t('aiAccounts.report.costUnknown')
                      : t('aiAccounts.report.cost', { amount: row.costUsd.toFixed(2) }),
                },
                ...(row.borrowedRequests === 0
                  ? []
                  : [
                      {
                        id: 'borrowed',
                        label: t('aiAccounts.report.borrowed', { count: String(row.borrowedRequests) }),
                      },
                    ]),
                ...(row.misbilledRequests === 0
                  ? []
                  : [
                      {
                        id: 'misbilled',
                        label: t('aiAccounts.report.misbilled', { count: String(row.misbilledRequests) }),
                      },
                    ]),
              ];
              return (
                <ListRow
                  key={row.accountId}
                  title={row.label}
                  meta={meta}
                  trailing={
                    row.misbilledRequests === 0 ? undefined : (
                      <Text size="sm" tone="danger">
                        {t('aiAccounts.report.misbilledHelp')}
                      </Text>
                    )
                  }
                />
              );
            })}
          </RowList>
        )}
      </StateView>
    </Stack>
  );
}
