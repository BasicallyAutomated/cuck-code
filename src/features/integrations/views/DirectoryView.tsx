/**
 * The integrations directory: a FilterBar (search, category, all or installed) over a grid of ItemCards — what each
 * is, who makes it, whether it is installed — with Install (the consent step, InstallDialog) or Settings; a card opens
 * its details (IntegrationSheet, `?integration=`).
 */
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useCallback, useDeferredValue, useState } from 'react';
import {
  INTEGRATION_CATEGORIES,
  type Integration,
  type IntegrationCategory,
  type IntegrationList,
  type IntegrationQuery,
} from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { formatCount, pluralForm, toAsyncState } from '../../../app/shell/index.ts';
import { useUrlOverlay } from '../../../app/url-overlay.ts';
import { useCopy } from '../../../copy/index.ts';
import { FilterBar, Grid, ItemCard, Stack, StateView, type ActionSpec } from '@cuckcode/ui';
import { integrationIcon, integrationStatus } from '../describe.ts';
import { INTEGRATION_PARAM } from '../params.ts';
import { directoryQuery } from '../queries.ts';

const InstallDialog = lazy(() => import('./InstallDialog.tsx').then((module) => ({ default: module.InstallDialog })));
const ConfigureDialog = lazy(() =>
  import('./ConfigureDialog.tsx').then((module) => ({ default: module.ConfigureDialog })),
);
const IntegrationSheet = lazy(() =>
  import('./IntegrationSheet.tsx').then((module) => ({ default: module.IntegrationSheet })),
);

type CategoryFilter = IntegrationCategory | 'all';
type Show = 'all' | 'installed';

export function DirectoryView() {
  const t = useCopy();
  const { api } = useServices();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [show, setShow] = useState<Show>('all');
  const words = useDeferredValue(search.trim());
  const filter: IntegrationQuery = {
    ...(words === '' ? {} : { q: words }),
    ...(category === 'all' ? {} : { category }),
    ...(show === 'installed' ? { installed: true } : {}),
  };
  const query = useQuery(directoryQuery(api, filter));
  const sheet = useUrlOverlay(INTEGRATION_PARAM);
  const [installing, setInstalling] = useState<Integration | null>(null);
  const [configuring, setConfiguring] = useState<Integration | null>(null);
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const count = query.data?.integrations.length;

  const actionsOf = (integration: Integration): ActionSpec[] =>
    integration.installation === null
      ? [
          {
            id: 'install',
            label: t('integrations.common.install'),
            icon: 'plus',
            variant: 'primary',
            onSelect: () => {
              setInstalling(integration);
            },
          },
        ]
      : integration.configFields.length === 0
        ? []
        : [
            {
              id: 'configure',
              label: t('integrations.common.configure'),
              icon: 'settings',
              onSelect: () => {
                setConfiguring(integration);
              },
            },
          ];

  return (
    <Stack gap="4">
      <FilterBar
        label={t('integrations.directory.filters')}
        filters={[
          {
            kind: 'search',
            id: 'q',
            label: t('integrations.directory.search'),
            placeholder: t('integrations.directory.searchPlaceholder'),
            value: search,
            onChange: setSearch,
          },
          {
            kind: 'select',
            id: 'category',
            label: t('integrations.directory.category'),
            value: category,
            onChange: (value) => {
              setCategory(value as CategoryFilter);
            },
            options: [
              { value: 'all', label: t('integrations.categories.all') },
              ...INTEGRATION_CATEGORIES.map((value) => ({ value, label: t(`integrations.categories.${value}`) })),
            ],
          },
          {
            kind: 'segmented',
            id: 'show',
            label: t('integrations.directory.show'),
            value: show,
            onChange: (value) => {
              setShow(value as Show);
            },
            options: [
              { value: 'all', label: t('integrations.directory.showAll') },
              { value: 'installed', label: t('integrations.directory.showInstalled') },
            ],
          },
        ]}
        {...(count === undefined
          ? {}
          : {
              summary:
                pluralForm(count) === 'one'
                  ? t('integrations.directory.count.one', { count: formatCount(count) })
                  : t('integrations.directory.count.other', { count: formatCount(count) }),
            })}
      />
      <StateView
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('integrations.directory.regionLabel')}
        isEmpty={(data: IntegrationList) => data.integrations.length === 0}
        empty={{
          icon: 'routeIntegrations',
          title: t('integrations.directory.empty.title'),
          description: t('integrations.directory.empty.description'),
        }}
        errorTitle={t('integrations.directory.errorTitle')}
      >
        {(data) => (
          <Grid as="ul" minColumn="md" gap="4" aria-label={t('integrations.directory.listLabel')}>
            {data.integrations.map((integration) => {
              const status = integrationStatus(integration);
              const actions = actionsOf(integration);
              return (
                <ItemCard
                  key={integration.id}
                  as="li"
                  icon={integrationIcon(integration)}
                  title={integration.name}
                  description={integration.summary}
                  {...(status === undefined ? {} : { status })}
                  meta={[
                    {
                      id: 'publisher',
                      label: integration.publisher.name,
                      ...(integration.publisher.verified ? { icon: 'verified' as const } : {}),
                    },
                    { id: 'kind', label: t(`integrations.common.kind.${integration.kind}`) },
                    { id: 'category', label: t(`integrations.categories.${integration.category}`) },
                  ]}
                  onOpen={() => {
                    sheet.open(integration.id);
                  }}
                  openLabel={t('integrations.common.details')}
                  {...(actions.length === 0
                    ? {}
                    : { actions, actionsLabel: t('integrations.common.actions', { name: integration.name }) })}
                />
              );
            })}
          </Grid>
        )}
      </StateView>
      {installing === null ? null : (
        <Suspense fallback={null}>
          <InstallDialog
            integration={installing}
            onClose={() => {
              setInstalling(null);
            }}
          />
        </Suspense>
      )}
      {configuring === null ? null : (
        <Suspense fallback={null}>
          <ConfigureDialog
            integration={configuring}
            onClose={() => {
              setConfiguring(null);
            }}
          />
        </Suspense>
      )}
      {sheet.value === null ? null : (
        <Suspense fallback={null}>
          <IntegrationSheet integrationId={sheet.value} onClose={sheet.close} />
        </Suspense>
      )}
    </Stack>
  );
}
