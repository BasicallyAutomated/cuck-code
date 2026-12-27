/**
 * MemoryList — a RowList of ListRows, one per memory: its text, when it changed and where it was learned, and an
 * ActionBar of icon-only Edit / Forget buttons whose names carry an excerpt of the memory ("Forget memory: Prefers
 * metric units"), so each is distinct in a list of controls.
 */
import { t } from '../adapters/strings.ts';
import type { ActionSpec, MemoryListProps, MetaItem } from '../types.ts';
import { ActionBar } from '../ActionBar/ActionBar.tsx';
import { ListRow } from '../ListRow/ListRow.tsx';
import { RowList } from '../RowList/RowList.tsx';

/** How much of a memory its buttons' names repeat. */
const EXCERPT_LENGTH = 48;

const excerptOf = (text: string): string =>
  text.length <= EXCERPT_LENGTH ? text : `${text.slice(0, EXCERPT_LENGTH).trimEnd()}…`;

export function MemoryList({ label, items, onEdit, onForget, empty }: MemoryListProps) {
  return (
    <RowList label={label} isEmpty={items.length === 0} {...(empty === undefined ? {} : { empty })}>
      {items.map((item) => {
        const excerpt = excerptOf(item.text);
        const actions: ActionSpec[] = [
          ...(onEdit === undefined
            ? []
            : [
                {
                  id: 'edit',
                  label: t('ui.memoryList.edit', { excerpt }),
                  icon: 'edit' as const,
                  iconOnly: true,
                  onSelect: () => {
                    onEdit(item.id);
                  },
                },
              ]),
          ...(onForget === undefined
            ? []
            : [
                {
                  id: 'forget',
                  label: t('ui.memoryList.forget', { excerpt }),
                  icon: 'trash' as const,
                  iconOnly: true,
                  onSelect: () => {
                    onForget(item.id);
                  },
                },
              ]),
        ];
        const meta: MetaItem[] = [
          { id: 'updated', label: t('ui.memoryList.updated'), time: item.updatedAt },
          ...(item.source === undefined
            ? []
            : [{ id: 'source', label: t('ui.memoryList.source', { source: item.source }) }]),
        ];
        return (
          <ListRow
            key={item.id}
            title={item.text}
            meta={meta}
            {...(actions.length === 0
              ? {}
              : { trailing: <ActionBar label={t('ui.memoryList.actions')} actions={actions} align="end" /> })}
          />
        );
      })}
    </RowList>
  );
}
