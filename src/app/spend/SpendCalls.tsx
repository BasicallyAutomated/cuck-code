/**
 * The calls behind the view: the AI ledger's rows for the period and every filter (GET /v1/ai-ledger), newest
 * first, a page at a time, and the whole set as the server's CSV (GET /v1/ai-ledger/export, at most
 * LEDGER_EXPORT_MAX_ROWS; past that the server refuses and the page says to narrow the view).
 */
import { useInfiniteQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import {
  LEDGER_EXPORT_MAX_ROWS,
  type LedgerExportQuery,
  type LedgerPage,
  type LedgerRow,
} from '../../api/contract/index.ts';
import {
  Button,
  DataTable,
  Heading,
  Inline,
  Stack,
  StateView,
  Text,
  useToast,
  type DataTableColumn,
} from '@cuckcode/ui';
import { useCopy } from '../../copy/index.ts';
import { errorSentence } from '../mutation-toast.ts';
import { useServices } from '../services.ts';
import { formatCount, toApiErrorBody, toAsyncState } from '../shell/index.ts';
import { csvFile, SPEND_FILE_NAMES } from './csv.ts';
import { formatMoney, formatTokens, formatWhen, systemLabel } from './labels.ts';
import { callsQueryOf, spendCallsQuery } from './queries.ts';
import type { SpendView } from './use-spend.ts';

function useColumns(): DataTableColumn<LedgerRow>[] {
  const t = useCopy();
  return [
    {
      id: 'at',
      header: t('spend.calls.columns.at'),
      rowHeader: true,
      sortValue: (row) => row.at,
      cell: (row) => formatWhen(row.at),
    },
    {
      id: 'system',
      header: t('spend.calls.columns.system'),
      sortValue: (row) => row.system,
      cell: (row) => systemLabel(row.system),
    },
    {
      id: 'model',
      header: t('spend.calls.columns.model'),
      sortValue: (row) => row.modelId ?? '',
      cell: (row) => row.modelId ?? t('spend.none.model'),
    },
    {
      id: 'account',
      header: t('spend.calls.columns.account'),
      sortValue: (row) => row.accountLabel ?? '',
      cell: (row) => row.accountLabel ?? row.accountId ?? t('spend.none.account'),
    },
    { id: 'outcome', header: t('spend.calls.columns.outcome'), cell: (row) => t(`spend.calls.outcome.${row.outcome}`) },
    {
      id: 'tokens',
      header: t('spend.calls.columns.tokens'),
      align: 'end',
      sortValue: (row) => row.inputTokens + row.outputTokens,
      cell: (row) => formatTokens(row.inputTokens + row.outputTokens),
    },
    {
      id: 'cost',
      header: t('spend.calls.columns.cost'),
      align: 'end',
      sortValue: (row) => row.costUsd ?? -1,
      cell: (row) =>
        row.costUsd === null
          ? t('spend.table.noPrice')
          : row.billed
            ? formatMoney(row.costUsd)
            : t('spend.calls.equivalent', { amount: formatMoney(row.costUsd) }),
    },
  ];
}

export function SpendCalls({ view }: { readonly view: SpendView }) {
  const t = useCopy();
  const { api, platform } = useServices();
  const toast = useToast();
  const query = callsQueryOf(view);
  const calls = useInfiniteQuery(spendCallsQuery(api, query));
  const columns = useColumns();
  const [exporting, setExporting] = useState(false);
  const { refetch } = calls;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const save = platform.saveFile;
  const download = () => {
    if (save === undefined) return;
    setExporting(true);
    const body: LedgerExportQuery = { format: 'csv', ...query };
    api
      .exportAiLedger(body)
      .then((blob) => save(csvFile(SPEND_FILE_NAMES.calls, blob)))
      .catch((error: unknown) => {
        const tooMany = toApiErrorBody(error).code === 'validation';
        toast.show({
          title: t('spend.calls.downloadFailed'),
          description: tooMany
            ? t('spend.calls.tooMany', { max: formatCount(LEDGER_EXPORT_MAX_ROWS) })
            : errorSentence(error),
          tone: 'danger',
        });
      })
      .finally(() => {
        setExporting(false);
      });
  };
  return (
    <Stack gap="3" as="section" aria-labelledby="spend-calls-title">
      <Inline gap="3" wrap justify="between" align="center">
        <Heading level={3} size="md" id="spend-calls-title">
          {t('spend.calls.title')}
        </Heading>
        {save === undefined ? null : (
          <Button size="sm" variant="secondary" icon="download" loading={exporting} onClick={download}>
            {t('spend.calls.download')}
          </Button>
        )}
      </Inline>
      <StateView<{ readonly pages: readonly LedgerPage[] }>
        state={toAsyncState({ status: calls.status, data: calls.data, error: calls.error }, retry)}
        label={t('spend.calls.regionLabel')}
        errorTitle={t('spend.calls.errorTitle')}
        isEmpty={(data) => data.pages.every((page) => page.rows.length === 0)}
        empty={{
          icon: 'routeAnalytics',
          title: t('spend.calls.empty.title'),
          description: t('spend.calls.empty.description'),
        }}
      >
        {(data) => (
          <Stack gap="2">
            <DataTable<LedgerRow>
              label={t('spend.calls.regionLabel')}
              columns={columns}
              rows={data.pages.flatMap((page) => page.rows)}
              getRowId={(row) => row.id}
              maxHeight="lg"
            />
            {calls.hasNextPage ? (
              <Inline>
                <Button
                  size="sm"
                  variant="secondary"
                  loading={calls.isFetchingNextPage}
                  onClick={() => {
                    void calls.fetchNextPage();
                  }}
                >
                  {t('spend.calls.more')}
                </Button>
              </Inline>
            ) : (
              <Text size="sm" tone="muted">
                {t('spend.calls.end')}
              </Text>
            )}
          </Stack>
        )}
      </StateView>
    </Stack>
  );
}
