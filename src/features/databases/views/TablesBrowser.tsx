/**
 * A database's tables (managers only): pick a table or view, then page through its rows in a grid. On a table each
 * row can be proposed for a change or a delete, and a new row proposed; a view is read-only. A proposal opens
 * ProposeChangeDialog, which files an approval card and changes nothing itself.
 */
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useCallback, useState } from 'react';
import type {
  DatabaseCell,
  DatabaseChangeOperation,
  DatabaseRows,
  DatabaseTable,
  DatabaseTableList,
  LinkedDatabase,
} from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { formatCount, toAsyncState } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import {
  Button,
  DataTable,
  Inline,
  Menu,
  MetaLine,
  Select,
  Stack,
  StateView,
  Text,
  type DataTableColumn,
} from '@cuckcode/ui';
import styles from '../databases.module.css';
import { cellText, nextOffset, previousOffset, ROWS_PAGE_SIZE, rowsRange } from '../logic.ts';
import { rowsQuery, tablesQuery } from '../queries.ts';
import { verbatim } from './verbatim.ts';

const ProposeChangeDialog = lazy(() =>
  import('./ProposeChangeDialog.tsx').then((module) => ({ default: module.ProposeChangeDialog })),
);

const tableKey = (table: DatabaseTable): string =>
  table.schema === null ? table.name : `${table.schema}.${table.name}`;

export function TablesBrowser({ database }: { readonly database: LinkedDatabase }) {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery(tablesQuery(api, database.id));
  const [picked, setPicked] = useState<string | null>(null);
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <StateView
      state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
      label={t('databases.tables.regionLabel')}
      isEmpty={(data: DatabaseTableList) => data.tables.length === 0}
      empty={{
        icon: 'table',
        title: t('databases.tables.empty.title'),
        description: t('databases.tables.empty.description'),
      }}
      errorTitle={t('databases.tables.errorTitle')}
    >
      {(data) => {
        const table = data.tables.find((each) => tableKey(each) === picked) ?? data.tables[0];
        if (table === undefined) return null;
        return (
          <Stack gap="4">
            <div className={styles['picker']}>
              <Select
                label={t('databases.tables.pick')}
                value={tableKey(table)}
                options={data.tables.map((each) => ({
                  value: tableKey(each),
                  label:
                    each.kind === 'view'
                      ? t('databases.tables.view', { name: tableKey(each) })
                      : verbatim(tableKey(each)),
                }))}
                onChange={setPicked}
              />
            </div>
            <RowsGrid key={tableKey(table)} database={database} table={table} />
          </Stack>
        );
      }}
    </StateView>
  );
}

interface GridRow {
  readonly id: string;
  /** 1-based, across pages. */
  readonly n: number;
  readonly cells: readonly DatabaseCell[];
}

interface Proposal {
  readonly operation: DatabaseChangeOperation;
  readonly row: readonly DatabaseCell[] | null;
  readonly columns: readonly string[];
}

function CellText({ cell }: { readonly cell: DatabaseCell | undefined }) {
  const t = useCopy();
  const text = cell === undefined ? null : cellText(cell);
  return text === null ? (
    <Text size="sm" tone="subtle" mono>
      {t('databases.rows.null')}
    </Text>
  ) : (
    <Text size="sm" mono truncate={2}>
      {text}
    </Text>
  );
}

/** Builds the grid's columns: one per result column, then (on a table) the row's Change menu. */
function useColumns(
  page: DatabaseRows | undefined,
  editable: boolean,
  propose: (proposal: Proposal) => void,
): DataTableColumn<GridRow>[] {
  const t = useCopy();
  if (page === undefined) return [];
  const columns: DataTableColumn<GridRow>[] = page.columns.map((name, index) => ({
    id: `c${String(index)}`,
    header: verbatim(name),
    rowHeader: index === 0,
    cell: (row) => <CellText cell={row.cells[index]} />,
  }));
  if (!editable) return columns;
  return [
    ...columns,
    {
      id: 'change',
      header: t('databases.rows.change'),
      align: 'end',
      cell: (row) => (
        <Menu
          label={t('databases.rows.changeRow', { n: formatCount(row.n) })}
          icon="more"
          align="end"
          items={[
            {
              id: 'update',
              label: t('databases.rows.propose'),
              icon: 'edit',
              onSelect: () => {
                propose({ operation: 'update', row: row.cells, columns: page.columns });
              },
            },
            {
              id: 'delete',
              label: t('databases.rows.proposeDelete'),
              icon: 'trash',
              danger: true,
              onSelect: () => {
                propose({ operation: 'delete', row: row.cells, columns: page.columns });
              },
            },
          ]}
        />
      ),
    },
  ];
}

export function RowsGrid({ database, table }: { readonly database: LinkedDatabase; readonly table: DatabaseTable }) {
  const t = useCopy();
  const { api } = useServices();
  const [offset, setOffset] = useState(0);
  const query = useQuery(
    rowsQuery(api, database.id, {
      table: table.name,
      ...(table.schema === null ? {} : { schema: table.schema }),
      offset,
      limit: ROWS_PAGE_SIZE,
    }),
  );
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const editable = table.kind === 'table';
  const columns = useColumns(query.data, editable, setProposal);
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const label = t('databases.rows.label', { table: tableKey(table) });

  return (
    <Stack gap="3">
      {editable ? (
        <div className={styles['toolbar']}>
          <Text size="sm" tone="muted">
            {t('databases.rows.approvalNote')}
          </Text>
          <Button
            icon="tableRowAdd"
            onClick={() => {
              setProposal({ operation: 'insert', row: null, columns: query.data?.columns ?? [] });
            }}
          >
            {t('databases.rows.addRow')}
          </Button>
        </div>
      ) : null}
      <StateView
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={label}
        errorTitle={t('databases.rows.errorTitle')}
      >
        {(page) => {
          const range = rowsRange(page);
          const next = nextOffset(page);
          const previous = previousOffset(page);
          return (
            <Stack gap="2">
              <DataTable<GridRow>
                label={label}
                columns={columns}
                rows={page.rows.map((cells, index) => ({
                  id: String(page.offset + index),
                  n: page.offset + index + 1,
                  cells,
                }))}
                getRowId={(row) => row.id}
                empty={{ icon: 'table', title: t('databases.rows.empty') }}
                maxHeight="lg"
              />
              <Inline gap="3" justify="between" align="center" wrap>
                <MetaLine
                  items={[
                    ...(range === null
                      ? []
                      : [
                          {
                            id: 'range',
                            label: t('databases.rows.range', {
                              from: formatCount(range.from),
                              to: formatCount(range.to),
                            }),
                          },
                        ]),
                    {
                      id: 'took',
                      label: t('databases.rows.took', { ms: formatCount(page.ms) }),
                      icon: 'clock' as const,
                    },
                  ]}
                />
                {previous === null && next === null ? null : (
                  <Inline gap="2" role="group" aria-label={t('databases.rows.pages')}>
                    <Button
                      variant="ghost"
                      size="sm"
                      icon="chevronLeft"
                      disabled={previous === null}
                      onClick={() => {
                        if (previous !== null) setOffset(previous);
                      }}
                    >
                      {t('databases.rows.previous')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      icon="chevronRight"
                      iconPosition="end"
                      disabled={next === null}
                      onClick={() => {
                        if (next !== null) setOffset(next);
                      }}
                    >
                      {t('databases.rows.next')}
                    </Button>
                  </Inline>
                )}
              </Inline>
            </Stack>
          );
        }}
      </StateView>
      {proposal === null ? null : (
        <Suspense fallback={null}>
          <ProposeChangeDialog
            database={database}
            table={table}
            operation={proposal.operation}
            columns={proposal.columns}
            row={proposal.row}
            onClose={() => {
              setProposal(null);
            }}
          />
        </Suspense>
      )}
    </Stack>
  );
}
