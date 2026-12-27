/**
 * Connectors: the user's MCP servers as ItemCards (status in words, address, sign-in method, how many tools);
 * "Add connector" (ConnectorDialog); a card opens its details (ConnectorSheet, `?connector=`): connect, check again,
 * on/off, its tools and their permissions, remove. Lists follow a connector waiting for sign-in until it connects.
 */
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useCallback } from 'react';
import type { Connector, ConnectorList } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { toAsyncState } from '../../../app/shell/index.ts';
import { useUrlOverlay } from '../../../app/url-overlay.ts';
import { useCopy } from '../../../copy/index.ts';
import { Button, Grid, Inline, ItemCard, Stack, StateView, type MetaItem } from '@cuckcode/ui';
import { AGENTS_DETAIL_PARAMS } from '../params.ts';
import { connectorsQuery } from '../queries.ts';
import { connectorStatus, counted, hostOf } from '../status.ts';
import { useCreateDialog, useOpenCreated } from '../use-create-dialog.ts';

// Dialogs and sheets load when first opened: the list is what the view shows first.
const ConnectorDialog = lazy(() =>
  import('./ConnectorDialog.tsx').then((module) => ({ default: module.ConnectorDialog })),
);
const ConnectorSheet = lazy(() =>
  import('./ConnectorSheet.tsx').then((module) => ({ default: module.ConnectorSheet })),
);

export function ConnectorsView() {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery(connectorsQuery(api));
  const sheet = useUrlOverlay(AGENTS_DETAIL_PARAMS.connector);
  const [creating, setCreating] = useCreateDialog();
  const openCreated = useOpenCreated(AGENTS_DETAIL_PARAMS.connector);
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);

  const metaOf = (connector: Connector): MetaItem[] => [
    { id: 'host', label: hostOf(connector.url), icon: 'link', mono: true },
    { id: 'auth', label: t(`agents.connectors.auth.${connector.authMethod}`) },
    ...(connector.status === 'connected'
      ? [{ id: 'tools', label: counted('agents.connectors.toolCount', connector.toolCount), icon: 'tool' as const }]
      : []),
  ];

  return (
    <Stack gap="4">
      <Inline justify="end">
        <Button
          variant="primary"
          icon="plus"
          onClick={() => {
            setCreating(true);
          }}
        >
          {t('agents.connectors.newConnector')}
        </Button>
      </Inline>
      <StateView
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('agents.connectors.regionLabel')}
        isEmpty={(data: ConnectorList) => data.connectors.length === 0}
        empty={{
          icon: 'connector',
          title: t('agents.connectors.empty.title'),
          description: t('agents.connectors.empty.description'),
        }}
        errorTitle={t('agents.connectors.errorTitle')}
      >
        {(data) => (
          <Grid as="ul" minColumn="md" gap="4" aria-label={t('agents.connectors.listLabel')}>
            {data.connectors.map((connector) => (
              <ItemCard
                key={connector.id}
                as="li"
                icon="connector"
                title={connector.name}
                status={connectorStatus(connector.status)}
                meta={metaOf(connector)}
                onOpen={() => {
                  sheet.open(connector.id);
                }}
                openLabel={t('agents.common.details')}
                {...(connector.status === 'needs_auth'
                  ? {
                      actions: [
                        {
                          id: 'connect',
                          label: t('agents.connectors.connect'),
                          icon: 'connector',
                          onSelect: () => {
                            sheet.open(connector.id);
                          },
                        },
                      ],
                      actionsLabel: t('agents.common.actions', { name: connector.name }),
                    }
                  : {})}
              />
            ))}
          </Grid>
        )}
      </StateView>
      {creating ? (
        <Suspense fallback={null}>
          <ConnectorDialog
            onClose={() => {
              setCreating(false);
            }}
            onCreated={(connector) => {
              openCreated(connector.id);
            }}
          />
        </Suspense>
      ) : null}
      {sheet.value === null ? null : (
        <Suspense fallback={null}>
          <ConnectorSheet connectorId={sheet.value} onClose={sheet.close} />
        </Suspense>
      )}
    </Stack>
  );
}
