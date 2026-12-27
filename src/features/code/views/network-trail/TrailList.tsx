/**
 * The project's data trail (A4b.2, A4b.5): newest first, one row per time information left (or a block kept it in),
 * each naming the destination, the surface it came from, when, for whom and in which session. One status chip per
 * row (the outcome); everything else is meta text.
 */
import type { DataTrailEntry } from '../../../../api/contract/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import {
  Badge,
  Button,
  ListRow,
  RowList,
  SettingsSection,
  Stack,
  Text,
  formatBytes,
  type MetaItem,
} from '@cuckcode/ui';

const TONE = { sent: 'neutral', blocked: 'danger', failed: 'warning' } as const;

export function TrailList({
  items,
  refreshing,
  onRefresh,
}: {
  readonly items: readonly DataTrailEntry[];
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
}) {
  const t = useCopy();
  return (
    <SettingsSection
      id="code-data-trail-items"
      title={t('code.dataTrail.trailTitle')}
      description={t('code.dataTrail.trailDescription')}
    >
      <Stack gap="3">
        <div>
          <Button variant="secondary" icon="regenerate" loading={refreshing} onClick={onRefresh}>
            {t('code.dataTrail.refresh')}
          </Button>
        </div>
        <RowList label={t('code.dataTrail.trailTitle')} isEmpty={items.length === 0}>
          {items.map((item) => (
            <TrailRow key={item.id} item={item} />
          ))}
        </RowList>
        {items.length === 0 ? <Text tone="muted">{t('code.dataTrail.empty')}</Text> : null}
      </Stack>
    </SettingsSection>
  );
}

function TrailRow({ item }: { readonly item: DataTrailEntry }) {
  const t = useCopy();
  const meta: MetaItem[] = [
    {
      id: 'at',
      label: t('code.dataTrail.via', {
        surface: t(`code.dataTrail.surface.${item.surface}`),
        destination: t(`code.dataTrail.destination.${item.destinationKind}`),
      }),
      time: item.at,
    },
    ...(item.person === null ? [] : [{ id: 'person', label: t('code.dataTrail.person', { name: item.person }) }]),
    ...(item.sessionId === null
      ? []
      : [
          {
            id: 'session',
            label:
              item.sessionTitle === null
                ? t('code.dataTrail.sessionUnseen')
                : t('code.dataTrail.session', { title: item.sessionTitle }),
          },
        ]),
    ...(item.bytes === null || item.bytes === 0 ? [] : [{ id: 'bytes', label: formatBytes(item.bytes) }]),
  ];
  return (
    <ListRow
      title={item.destination}
      titleMono
      {...(item.detail === null ? {} : { description: item.detail })}
      badges={<Badge tone={TONE[item.outcome]}>{t(`code.dataTrail.outcome.${item.outcome}`)}</Badge>}
      meta={meta}
    />
  );
}
