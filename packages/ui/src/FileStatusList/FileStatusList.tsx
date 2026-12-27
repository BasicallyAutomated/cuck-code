/**
 * FileStatusList — a RowList of ListRows, one per file: the kind's thumbnail (FileThumb), the name, its kind and
 * size (MetaLine), a detail line, the processing status with its bar (StatusLine), and a Menu of actions named
 * after the file.
 */
import { t } from '../adapters/strings.ts';
import type { FileStatusListProps, MetaItem } from '../types.ts';
import { fileKind, fileKindLabel, formatBytes } from '../Chat/format.ts';
import { FileThumb } from '../Chat/FileThumb.tsx';
import { ListRow } from '../ListRow/ListRow.tsx';
import { Menu } from '../Menu/Menu.tsx';
import { RowList } from '../RowList/RowList.tsx';

export function FileStatusList({ label, items, actionsLabel, empty }: FileStatusListProps) {
  return (
    <RowList label={label} isEmpty={items.length === 0} {...(empty === undefined ? {} : { empty })}>
      {items.map((item) => {
        const kind = fileKind(item.mimeType);
        const meta: MetaItem[] = [
          { id: 'kind', label: fileKindLabel(kind) },
          { id: 'size', label: formatBytes(item.sizeBytes) },
          ...(item.detail === undefined ? [] : [{ id: 'detail', label: item.detail }]),
        ];
        return (
          <ListRow
            key={item.id}
            title={item.name}
            meta={meta}
            leading={<FileThumb kind={kind} size="sm" />}
            {...(item.status === undefined ? {} : { status: item.status })}
            {...(item.actions === undefined || item.actions.length === 0
              ? {}
              : {
                  trailing: (
                    <Menu
                      label={actionsLabel ?? t('ui.fileStatusList.actions', { name: item.name })}
                      icon="more"
                      items={item.actions}
                      align="end"
                    />
                  ),
                })}
          />
        );
      })}
    </RowList>
  );
}
