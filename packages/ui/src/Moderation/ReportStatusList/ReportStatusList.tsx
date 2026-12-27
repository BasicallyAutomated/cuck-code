/**
 * ReportStatusList — the user's reports as a RowList: per report a ListRow with what was reported, its status badge,
 * the kind, reason and time as facts, and the outcome once closed; a footer for paging.
 */
import type { ReportStatusListProps } from '../../types.ts';
import { ListRow } from '../../ListRow/ListRow.tsx';
import { RowList } from '../../RowList/RowList.tsx';
import { Stack } from '../../Stack/Stack.tsx';
import { ReportStatusBadge } from '../ReportStatusBadge/ReportStatusBadge.tsx';
import { t } from '../../adapters/strings.ts';

export function ReportStatusList({ label, items, empty, footer }: ReportStatusListProps) {
  return (
    <div data-ui="report-status-list">
      <Stack gap="2">
        <RowList label={label} empty={empty} isEmpty={items.length === 0}>
          {items.map((item) => (
            <ListRow
              key={item.id}
              title={item.title}
              badges={<ReportStatusBadge status={item.status} />}
              meta={[
                { id: 'kind', label: item.kind },
                { id: 'reason', label: item.reason },
                { id: 'at', label: t('ui.moderation.reportedAt'), time: item.reportedAt },
              ]}
              {...(item.outcome === undefined ? {} : { description: item.outcome })}
            />
          ))}
        </RowList>
        {footer ?? null}
      </Stack>
    </div>
  );
}
