/**
 * One breakdown as a sortable table (name, calls, cost, tokens, unpriced calls) with its CSV download, built from
 * the same rows the chart draws. A row's name drills into it when the breakdown can (`onOpen`).
 */
import { Button, DataTable, Inline, Stack, Text, type DataTableColumn } from '@cuckcode/ui';
import { useCopy, type CopyText } from '../../copy/index.ts';
import { useServices } from '../services.ts';
import { formatCount } from '../shell/index.ts';
import type { SpendRow } from './chart-data.ts';
import { csvFile, groupCsv } from './csv.ts';
import { asCopy, formatMoney, formatTokens } from './labels.ts';

export interface GroupTableProps {
  readonly label: CopyText;
  readonly rows: readonly SpendRow[];
  /** The download's file name (no extension). */
  readonly fileName: string;
  readonly onOpen?: ((row: SpendRow) => void) | undefined;
  /** The first column's header (default "Name"; "When" for the time table). */
  readonly groupHeader?: CopyText;
}

export function CostCell({ row }: { readonly row: SpendRow }) {
  const t = useCopy();
  return (
    <Stack gap="0">
      <Text size="sm">{row.cost === null ? t('spend.table.noPrice') : formatMoney(row.cost)}</Text>
      {row.equivalent && row.cost !== null ? (
        <Text size="xs" tone="muted">
          {t('spend.table.notBilled')}
        </Text>
      ) : null}
    </Stack>
  );
}

export function GroupTable({ label, rows, fileName, onOpen, groupHeader }: GroupTableProps) {
  const t = useCopy();
  const first = groupHeader ?? t('spend.table.columns.group');
  const { platform } = useServices();
  const columns: DataTableColumn<SpendRow>[] = [
    {
      id: 'group',
      header: first,
      rowHeader: true,
      sortValue: (row) => row.label,
      cell: (row) =>
        onOpen === undefined ? (
          row.label
        ) : (
          <Button
            variant="ghost"
            size="sm"
            align="start"
            onClick={() => {
              onOpen(row);
            }}
          >
            {asCopy(row.label)}
          </Button>
        ),
    },
    {
      id: 'calls',
      header: t('spend.table.columns.calls'),
      align: 'end',
      sortValue: (row) => row.calls,
      cell: (row) => formatCount(row.calls),
    },
    {
      id: 'cost',
      header: t('spend.table.columns.cost'),
      align: 'end',
      sortValue: (row) => row.cost ?? -1,
      cell: (row) => <CostCell row={row} />,
    },
    {
      id: 'tokens',
      header: t('spend.table.columns.tokens'),
      align: 'end',
      sortValue: (row) => row.tokens,
      cell: (row) => formatTokens(row.tokens),
    },
    {
      id: 'unpriced',
      header: t('spend.table.columns.unpriced'),
      align: 'end',
      sortValue: (row) => row.unpricedCalls,
      cell: (row) => formatCount(row.unpricedCalls),
    },
  ];
  const save = platform.saveFile;
  return (
    <Stack gap="2">
      <DataTable<SpendRow>
        label={label}
        columns={columns}
        rows={rows}
        getRowId={(row) => row.key}
        empty={{ title: t('spend.table.empty') }}
        maxHeight="md"
      />
      {save === undefined || rows.length === 0 ? null : (
        <Inline>
          <Button
            size="sm"
            variant="secondary"
            icon="download"
            onClick={() => {
              void save(
                csvFile(
                  fileName,
                  groupCsv(rows, {
                    group: first,
                    calls: t('spend.table.columns.calls'),
                    cost: t('spend.table.columns.cost'),
                    billed: t('spend.table.columns.billed'),
                    tokens: t('spend.table.columns.tokens'),
                    unpricedCalls: t('spend.table.columns.unpriced'),
                    unpricedTokens: t('spend.table.columns.unpricedTokens'),
                  }),
                ),
              );
            }}
          >
            {t('spend.table.download', { name: label })}
          </Button>
        </Inline>
      )}
    </Stack>
  );
}
