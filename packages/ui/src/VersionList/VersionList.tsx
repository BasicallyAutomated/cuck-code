/**
 * VersionList — the versions of a thing, newest first (the props' JSDoc in ../types.ts says when to use it): a
 * RowList of ListRows, each "Version 3" with "Current" on the one in use, its summary, who made it and how long ago
 * and where a restore came from; Restore on the others (named "Restore", described by "Version 2"), loading while it
 * runs.
 */
import { useId } from 'react';
import { t } from '../adapters/strings.ts';
import type { MetaItem, VersionListProps } from '../types.ts';
import { Badge } from '../Badge/Badge.tsx';
import { Button } from '../Button/Button.tsx';
import { formatTimeAgo } from '../Chat/format.ts';
import { ListRow } from '../ListRow/ListRow.tsx';
import { RowList } from '../RowList/RowList.tsx';

export function VersionList({ label, versions, current, onRestore, restoring = null }: VersionListProps) {
  const baseId = useId();
  return (
    <RowList label={label}>
      {versions.map((item) => {
        const titleId = `${baseId}-${String(item.version)}`;
        const meta: MetaItem[] = [
          {
            id: 'made',
            label: t('ui.versionList.meta', {
              author: t(`ui.versionList.author.${item.author}`),
              time: formatTimeAgo(item.createdAt),
            }),
          },
          ...(item.restoredFrom === undefined
            ? []
            : [{ id: 'restored', label: t('ui.versionList.restoredFrom', { version: item.restoredFrom }) }]),
        ];
        return (
          <ListRow
            key={item.version}
            title={t('ui.versionList.version', { version: item.version })}
            titleId={titleId}
            {...(item.version === current
              ? { badges: <Badge tone="accent">{t('ui.versionList.current')}</Badge> }
              : {})}
            {...(item.summary === undefined || item.summary.trim() === '' ? {} : { description: item.summary })}
            meta={meta}
            {...(onRestore === undefined || item.version === current
              ? {}
              : {
                  trailing: (
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={restoring === item.version}
                      aria-describedby={titleId}
                      onClick={() => {
                        onRestore(item.version);
                      }}
                    >
                      {t('ui.versionList.restore')}
                    </Button>
                  ),
                })}
          />
        );
      })}
    </RowList>
  );
}
