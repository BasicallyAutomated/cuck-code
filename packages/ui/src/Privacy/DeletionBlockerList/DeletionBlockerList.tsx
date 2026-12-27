/**
 * DeletionBlockerList — what must happen before a deletion can go ahead (props and when to use it: ../../types.ts):
 * a warning Callout titled by `title`, one ListRow per blocker with its action at the end. Nothing is drawn when
 * there is no blocker.
 */
import type { DeletionBlockerListProps } from '../../types.ts';
import { ActionBar } from '../../ActionBar/ActionBar.tsx';
import { Callout } from '../../Callout/Callout.tsx';
import { ListRow } from '../../ListRow/ListRow.tsx';
import { RowList } from '../../RowList/RowList.tsx';

export function DeletionBlockerList({ title, items }: DeletionBlockerListProps) {
  if (items.length === 0) return null;
  return (
    <div data-ui="deletion-blocker-list">
      <Callout tone="warning" title={title}>
        <RowList label={title} divided={false}>
          {items.map((item) => (
            <ListRow
              key={item.id}
              title={item.label}
              {...(item.action === undefined ? {} : { trailing: <ActionBar actions={[item.action]} /> })}
            />
          ))}
        </RowList>
      </Callout>
    </div>
  );
}
