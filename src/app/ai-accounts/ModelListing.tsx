/**
 * Settings › My AI accounts › Where the models come from: each key that asks its vendor for its model list (an AI
 * account's, or one set on the server), how many models its last list holds and when it asked, or why it did not
 * answer; "Refresh models" asks every key now (server/core/llm/live-catalogue.ts). After a launch whose listing
 * failed, the picker lacked the accounts' models and nothing said so (2026-12-03): this is where it shows.
 */
import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { ModelListing, ModelListingSource } from '../../api/contract/index.ts';
import { useCopy } from '../../copy/index.ts';
import { useServices } from '../services.ts';
import { formatCount, pluralForm, toAsyncState } from '../shell/index.ts';
import {
  Button,
  Callout,
  Heading,
  Inline,
  ListRow,
  RowList,
  Stack,
  StateView,
  Text,
  type MetaItem,
} from '@cuckcode/ui';
import { modelListingQuery } from './queries.ts';
import { useRefreshModelListing } from './use-accounts.ts';

const MINUTE = 60_000;

export function ModelListingSection() {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery(modelListingQuery(api));
  const refresh = useRefreshModelListing();
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);

  // How long before this answer was read (render stays pure; a refetch, or Refresh models, moves it on).
  const readAt = query.dataUpdatedAt;
  const agoOf = (iso: string): string => {
    const minutes = Math.max(0, Math.floor((readAt - new Date(iso).getTime()) / MINUTE));
    if (Number.isNaN(minutes)) return iso;
    if (minutes < 1) return t('aiAccounts.listing.ago.now');
    if (minutes < 60) return t('aiAccounts.listing.ago.minutes', { count: formatCount(minutes) });
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return t('aiAccounts.listing.ago.hours', { count: formatCount(hours) });
    return t('aiAccounts.listing.ago.days', { count: formatCount(Math.floor(hours / 24)) });
  };
  const titleOf = (source: ModelListingSource): string => {
    const vendor = t(`aiAccounts.accounts.vendors.${source.vendor}`);
    return source.label === null
      ? t('aiAccounts.listing.server', { vendor })
      : t('aiAccounts.listing.account', { vendor, label: source.label });
  };
  const metaOf = (source: ModelListingSource): MetaItem[] => [
    {
      id: 'models',
      label: t(`aiAccounts.listing.models.${pluralForm(source.models)}`, { count: formatCount(source.models) }),
    },
    { id: 'at', label: source.at === null ? t('aiAccounts.listing.notYet') : agoOf(source.at) },
  ];

  return (
    <Stack gap="3">
      <Inline justify="between" align="center" gap="3" wrap>
        <Heading level={3} size="md">
          {t('aiAccounts.listing.title')}
        </Heading>
        <Button
          size="sm"
          variant="secondary"
          icon="regenerate"
          loading={refresh.isPending}
          onClick={() => {
            refresh.mutate();
          }}
        >
          {t('aiAccounts.listing.refresh')}
        </Button>
      </Inline>
      <Text size="sm" tone="muted">
        {t('aiAccounts.listing.description')}
      </Text>
      <StateView
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('aiAccounts.listing.regionLabel')}
        isEmpty={(data: ModelListing) => data.sources.length === 0 && data.accountsError === null}
        empty={{
          icon: 'apiKey',
          title: t('aiAccounts.listing.empty.title'),
          description: t('aiAccounts.listing.empty.description'),
        }}
        errorTitle={t('aiAccounts.listing.errorTitle')}
      >
        {(data) => (
          <Stack gap="3">
            {data.accountsError === null ? null : (
              <Callout tone="warning" icon="warning">
                {t('aiAccounts.listing.accountsFailed', { error: data.accountsError })}
              </Callout>
            )}
            <RowList label={t('aiAccounts.listing.listLabel')} isEmpty={data.sources.length === 0}>
              {data.sources.map((source) => (
                <ListRow
                  key={source.source}
                  title={titleOf(source)}
                  meta={metaOf(source)}
                  {...(source.error === null
                    ? {}
                    : { status: { tone: 'danger', label: t('aiAccounts.listing.failed', { error: source.error }) } })}
                />
              ))}
            </RowList>
          </Stack>
        )}
      </StateView>
    </Stack>
  );
}
