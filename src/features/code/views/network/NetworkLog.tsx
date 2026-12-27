/**
 * The project sandbox's egress log (A4b.3): the newest requests through the runner's proxy, each with where it
 * went and what the proxy decided. A canary trip (A3.19's hook in the proxy) and lines the runner had to drop are
 * said first, above the list, because either changes how far the list can be trusted.
 */
import type { CodeEgressRequest, CodeProjectEgress } from '../../../../api/contract/index.ts';
import { formatCount, pluralForm } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import {
  Badge,
  Button,
  Callout,
  ListRow,
  RowList,
  SettingsSection,
  Stack,
  Text,
  formatBytes,
  type MetaItem,
} from '@cuckcode/ui';

export function NetworkLog({
  egress,
  refreshing,
  onRefresh,
}: {
  readonly egress: CodeProjectEgress;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
}) {
  const t = useCopy();
  const tripped = egress.items.some((item) => item.canary !== null);
  return (
    <SettingsSection
      id="code-network-requests"
      title={t('code.network.requestsTitle')}
      description={t('code.network.requestsDescription')}
    >
      <Stack gap="3">
        {tripped ? (
          <Callout tone="danger" icon="security" title={t('code.network.canaryTitle')}>
            {t('code.network.canaryBody')}
          </Callout>
        ) : null}
        {egress.dropped > 0 ? (
          <Callout tone="warning" icon="warning">
            {t(`code.network.dropped.${pluralForm(egress.dropped)}`, { count: formatCount(egress.dropped) })}
          </Callout>
        ) : null}
        <div>
          <Button variant="secondary" icon="regenerate" loading={refreshing} onClick={onRefresh}>
            {t('code.network.refresh')}
          </Button>
        </div>
        <RowList label={t('code.network.requestsTitle')} isEmpty={egress.items.length === 0}>
          {egress.items.map((item) => (
            <RequestRow key={item.id} item={item} />
          ))}
        </RowList>
        {egress.items.length === 0 ? (
          <Text tone="muted">{t(egress.network === 'off' ? 'code.network.emptyOff' : 'code.network.empty')}</Text>
        ) : null}
      </Stack>
    </SettingsSection>
  );
}

function RequestRow({ item }: { readonly item: CodeEgressRequest }) {
  const t = useCopy();
  const meta: MetaItem[] = [
    { id: 'at', label: item.method, mono: true, time: item.startedAt },
    ...(item.route === null ? [] : [{ id: 'route', label: t('code.network.route', { name: item.route }) }]),
    ...(item.decision === 'allowed'
      ? [{ id: 'bytes', label: t('code.network.downloaded', { bytes: formatBytes(item.bytesDown) }) }]
      : []),
    ...(item.canary === null
      ? []
      : [{ id: 'canary', label: t(`code.network.canaryWhere.${item.canary}`), tone: 'danger' as const }]),
  ];
  return (
    <ListRow
      title={`${item.host}:${String(item.port)}`}
      titleMono
      {...(item.decision === 'allowed' ? {} : { description: t(`code.network.reason.${item.reason}`) })}
      badges={
        <Badge tone={item.decision === 'allowed' ? 'success' : 'danger'}>
          {t(`code.network.decision.${item.decision}`)}
        </Badge>
      }
      meta={meta}
    />
  );
}
