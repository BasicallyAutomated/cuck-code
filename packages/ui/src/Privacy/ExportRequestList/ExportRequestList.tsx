/**
 * ExportRequestList — the history of "download my data" archives (props and when to use it: ../../types.ts): a named
 * RowList of ExportRequestRows, newest first as given, or the `empty` line.
 */
import type { ExportRequestListProps } from '../../types.ts';
import { RowList } from '../../RowList/RowList.tsx';
import { ExportRequestRow } from '../ExportRequestRow/ExportRequestRow.tsx';

export function ExportRequestList({ label, items, onDownload, empty }: ExportRequestListProps) {
  return (
    <div data-ui="export-request-list">
      <RowList label={label} empty={empty} isEmpty={items.length === 0}>
        {items.map((item) => (
          <ExportRequestRow key={item.id} item={item} onDownload={onDownload} />
        ))}
      </RowList>
    </div>
  );
}
