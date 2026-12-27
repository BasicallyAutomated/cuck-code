/**
 * AppListBlock — a collection's records as a RowList of ListRows (the props' JSDoc in ../../types.ts says when to use it):
 * newest first (a list shows what just happened), StateView's four states, Delete per item when allowed.
 */
import { CREATED_AT_COLUMN, type AppField } from '../../contract/index.ts';
import { t } from '../../adapters/strings.ts';
import type { AppListBlockProps } from '../../types.ts';
import { formatValue } from '../../Chart/format.ts';
import { Heading } from '../../Heading/Heading.tsx';
import { IconButton } from '../../IconButton/IconButton.tsx';
import { ListRow } from '../../ListRow/ListRow.tsx';
import { RowList } from '../../RowList/RowList.tsx';
import { Stack } from '../../Stack/Stack.tsx';
import { StateView } from '../../StateView/StateView.tsx';
import { useRecordDelete } from '../records.ts';
import { dataText, useAppRuntime, valueText } from '../runtime.ts';

const formatNumber = (value: number): string => formatValue(value);

export function AppListBlock({ block }: AppListBlockProps) {
  const runtime = useAppRuntime();
  const collection = runtime.collection(block.collection);
  const remove = useRecordDelete(collection, block.allowDelete === true);
  if (collection === undefined) return null;
  const fieldOf = (id: string | undefined): AppField | typeof CREATED_AT_COLUMN | undefined =>
    id === CREATED_AT_COLUMN ? CREATED_AT_COLUMN : collection.fields.find((field) => field.id === id);
  const primary = fieldOf(block.primary);
  const secondary = fieldOf(block.secondary);
  const name = dataText(block.title ?? collection.label);
  return (
    <Stack gap="2">
      {block.title === undefined ? null : (
        <Heading level={runtime.headingLevel} size="md">
          {block.title}
        </Heading>
      )}
      <StateView
        state={runtime.records(collection.id)}
        label={t('ui.apps.records.region', { name })}
        isEmpty={(records) => records.length === 0}
        empty={{ icon: 'list', title: t('ui.apps.records.empty'), description: t('ui.apps.records.emptyHint') }}
      >
        {(records) => {
          const items = [...records].reverse().map((record) => {
            const main = primary === undefined ? '' : valueText(record, primary, formatNumber);
            return {
              id: record.id,
              primary: main === '' ? t('ui.apps.records.thisRecord') : main,
              ...(secondary === undefined ? {} : { secondary: valueText(record, secondary, formatNumber) }),
            };
          });
          return (
            <RowList label={name}>
              {items.map((item) => (
                <ListRow
                  key={item.id}
                  title={item.primary}
                  {...(item.secondary === undefined || item.secondary === '' ? {} : { description: item.secondary })}
                  {...(remove === null
                    ? {}
                    : {
                        trailing: (
                          <IconButton
                            icon="trash"
                            size="sm"
                            variant="ghost"
                            label={t('ui.apps.records.deleteNamed', { name: item.primary })}
                            onClick={() => {
                              const record = records.find((candidate) => candidate.id === item.id);
                              if (record !== undefined) void remove(record, item.primary);
                            }}
                          />
                        ),
                      })}
                />
              ))}
            </RowList>
          );
        }}
      </StateView>
    </Stack>
  );
}
