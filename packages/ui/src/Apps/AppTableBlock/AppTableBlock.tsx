/**
 * AppTableBlock — a collection's records in a DataTable (the props' JSDoc in ../../types.ts says when to use it):
 * StateView gives the loading and error states, the table its empty one; columns sort; numbers align to the end;
 * the record's first text column names it (its Delete action, the delete question). Oldest first, as stored.
 */
import type { AppDataRecord } from '../../contract/app-contract.generated.ts';
import { CREATED_AT_COLUMN, type AppField } from '../../contract/index.ts';
import { t } from '../../adapters/strings.ts';
import type { AppTableBlockProps, DataTableColumn } from '../../types.ts';
import { formatValue } from '../../Chart/format.ts';
import { DataTable } from '../../DataTable/DataTable.tsx';
import { Heading } from '../../Heading/Heading.tsx';
import { IconButton } from '../../IconButton/IconButton.tsx';
import { Stack } from '../../Stack/Stack.tsx';
import { StateView } from '../../StateView/StateView.tsx';
import { useRecordDelete } from '../records.ts';
import { dataText, sortValue, useAppRuntime, valueText } from '../runtime.ts';

const formatNumber = (value: number): string => formatValue(value);

export function AppTableBlock({ block }: AppTableBlockProps) {
  const runtime = useAppRuntime();
  const collection = runtime.collection(block.collection);
  const remove = useRecordDelete(collection, block.allowDelete === true);
  if (collection === undefined) return null;
  const columns = block.columns.flatMap((id): (AppField | typeof CREATED_AT_COLUMN)[] => {
    if (id === CREATED_AT_COLUMN) return [CREATED_AT_COLUMN];
    const field = collection.fields.find((candidate) => candidate.id === id);
    return field === undefined ? [] : [field];
  });
  const nameColumn = columns.find((column) => column !== CREATED_AT_COLUMN && column.type === 'text');
  const nameOf = (record: AppDataRecord): string => {
    const text = nameColumn === undefined ? '' : valueText(record, nameColumn, formatNumber);
    return text === '' ? t('ui.apps.records.thisRecord') : text;
  };
  const name = dataText(block.title ?? collection.label);
  const tableColumns: DataTableColumn<AppDataRecord>[] = [
    ...columns.map((column, index): DataTableColumn<AppDataRecord> => {
      const numeric = column !== CREATED_AT_COLUMN && column.type === 'number';
      return {
        id: column === CREATED_AT_COLUMN ? CREATED_AT_COLUMN : column.id,
        header: column === CREATED_AT_COLUMN ? t('ui.apps.values.createdAt') : dataText(column.label),
        cell: (record) => valueText(record, column, formatNumber),
        sortValue: (record) => sortValue(record, column),
        ...(numeric ? { align: 'end' as const } : {}),
        ...(index === 0 ? { rowHeader: true } : {}),
      };
    }),
    ...(remove === null
      ? []
      : [
          {
            id: 'delete',
            header: t('ui.apps.records.actions'),
            align: 'end' as const,
            cell: (record: AppDataRecord) => (
              <IconButton
                icon="trash"
                size="sm"
                variant="ghost"
                label={t('ui.apps.records.deleteNamed', { name: nameOf(record) })}
                onClick={() => {
                  void remove(record, nameOf(record));
                }}
              />
            ),
          },
        ]),
  ];
  return (
    <Stack gap="2">
      {block.title === undefined ? null : (
        <Heading level={runtime.headingLevel} size="md">
          {block.title}
        </Heading>
      )}
      <StateView state={runtime.records(collection.id)} label={t('ui.apps.records.region', { name })}>
        {(records) => (
          <DataTable
            label={name}
            columns={tableColumns}
            rows={records}
            getRowId={(record) => record.id}
            maxHeight="lg"
            empty={{
              icon: 'blockTable',
              title: t('ui.apps.records.empty'),
              description: t('ui.apps.records.emptyHint'),
            }}
          />
        )}
      </StateView>
    </Stack>
  );
}
