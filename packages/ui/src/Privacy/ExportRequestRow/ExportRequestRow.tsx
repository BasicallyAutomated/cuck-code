/**
 * ExportRequestRow — one "download my data" archive (props and when to use it: ../../types.ts): a ListRow titled by
 * the request's date, its status in words (an indeterminate bar while preparing), its size and its link's expiry as
 * a MetaLine, and Download (described by the row's title) while it is ready.
 */
import { useId } from 'react';
import { t } from '../../adapters/strings.ts';
import type { DataExportState, ExportRequestRowProps, MetaItem, StatusSpec } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { formatBytes } from '../../Chat/format.ts';
import { ListRow } from '../../ListRow/ListRow.tsx';
import { formatInstant } from '../../lib/instant-format.ts';

const STATUS: Readonly<Record<DataExportState, () => StatusSpec>> = {
  preparing: () => ({ tone: 'accent', label: t('ui.exportRequest.status.preparing'), progress: null }),
  ready: () => ({ tone: 'success', label: t('ui.exportRequest.status.ready') }),
  expired: () => ({ tone: 'neutral', label: t('ui.exportRequest.status.expired') }),
  failed: () => ({ tone: 'danger', label: t('ui.exportRequest.status.failed') }),
};

export function ExportRequestRow({ item, onDownload }: ExportRequestRowProps) {
  const titleId = useId();
  const meta: MetaItem[] = [];
  if (item.sizeBytes !== null) meta.push({ id: 'size', label: formatBytes(item.sizeBytes) });
  if (item.expiresAt !== null && (item.status === 'ready' || item.status === 'expired')) {
    meta.push({
      id: 'expires',
      label: item.status === 'ready' ? t('ui.exportRequest.expires') : t('ui.exportRequest.expiredOn'),
      time: item.expiresAt,
    });
  }
  return (
    <ListRow
      title={t('ui.exportRequest.title', { date: formatInstant(item.requestedAt, 'dateYear') })}
      titleId={titleId}
      status={STATUS[item.status]()}
      {...(meta.length === 0 ? {} : { meta })}
      {...(item.status === 'ready'
        ? {
            trailing: (
              <Button
                size="sm"
                icon="download"
                aria-describedby={titleId}
                onClick={() => {
                  onDownload(item.id);
                }}
              >
                {t('ui.exportRequest.download')}
              </Button>
            ),
          }
        : {})}
    />
  );
}
