/**
 * A connector's details in a Sheet (`?connector=<id>`): its status, address and sign-in method, what went wrong,
 * Connect (then the backend's sign-in page as an external link), Check again, on/off, its tools with their
 * permissions (ToolPermissionList), and Remove (asks first).
 */
import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { ConnectorDetails } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { toAsyncState } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import {
  ActionBar,
  Callout,
  DescriptionList,
  Link,
  Sheet,
  Stack,
  StateView,
  StatusLine,
  Switch,
  Text,
  ToolPermissionList,
  useConfirm,
  type ActionSpec,
} from '@cuckcode/ui';
import { connectorQuery } from '../queries.ts';
import { connectorStatus, errorText } from '../status.ts';
import { useConnectorActions } from './connector-actions.ts';
import { toPermissionItem, usePendingPermissions, useSetToolPermission } from './tool-permission.ts';

export interface ConnectorSheetProps {
  readonly connectorId: string;
  readonly onClose: () => void;
}

export function ConnectorSheet({ connectorId, onClose }: ConnectorSheetProps) {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery(connectorQuery(api, connectorId));
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const connector = query.data;

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={
        connector === undefined ? t('agents.connectors.sheet.regionLabel') : t('agents.data', { value: connector.name })
      }
    >
      <StateView
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('agents.connectors.sheet.regionLabel')}
        errorTitle={t('agents.connectors.sheet.errorTitle')}
      >
        {(data) => <ConnectorPanel connector={data} onClose={onClose} />}
      </StateView>
    </Sheet>
  );
}

function ConnectorPanel({
  connector,
  onClose,
}: {
  readonly connector: ConnectorDetails;
  readonly onClose: () => void;
}) {
  const t = useCopy();
  const confirm = useConfirm();
  const { connect, refresh, toggle, remove } = useConnectorActions();
  const setPermission = useSetToolPermission();
  const pending = usePendingPermissions();
  const signInUrl =
    connect.data !== undefined && connect.variables.id === connector.id && connector.status === 'needs_auth'
      ? connect.data.authorizationUrl
      : null;
  const needsSignIn =
    connector.authMethod !== 'none' && (connector.status === 'needs_auth' || connector.status === 'error');

  const actions: ActionSpec[] = [
    ...(needsSignIn && connector.enabled
      ? [
          {
            id: 'connect',
            label: t('agents.connectors.connect'),
            icon: 'connector',
            variant: 'primary',
            loading: connect.isPending,
            onSelect: () => {
              if (!connect.isPending) connect.mutate(connector);
            },
          } satisfies ActionSpec,
        ]
      : []),
    {
      id: 'refresh',
      label: t('agents.connectors.refresh'),
      icon: 'regenerate',
      loading: refresh.isPending,
      disabled: !connector.enabled,
      onSelect: () => {
        if (!refresh.isPending) refresh.mutate(connector);
      },
    },
    {
      id: 'remove',
      label: t('agents.connectors.remove'),
      icon: 'trash',
      variant: 'danger',
      loading: remove.isPending,
      onSelect: () => {
        void confirm({
          title: t('agents.connectors.removeConfirm.title', { name: connector.name }),
          description: t('agents.connectors.removeConfirm.description'),
          confirmLabel: t('agents.connectors.removeConfirm.confirm'),
          tone: 'danger',
        }).then((yes) => {
          if (yes) remove.mutate(connector, { onSuccess: onClose });
        });
      },
    },
  ];

  return (
    <Stack gap="5">
      <StatusLine status={connectorStatus(connector.status)} />
      <DescriptionList
        items={[
          {
            id: 'address',
            term: t('agents.connectors.sheet.address'),
            details: (
              <Text mono size="sm">
                {connector.url}
              </Text>
            ),
          },
          {
            id: 'auth',
            term: t('agents.connectors.sheet.signIn'),
            details: t(`agents.connectors.auth.${connector.authMethod}`),
          },
        ]}
      />
      {connector.lastError === null ? null : (
        <Callout tone="danger" title={t('agents.connectors.sheet.problem')}>
          {errorText(connector.lastError)}
        </Callout>
      )}
      {signInUrl === null ? null : (
        <Callout tone="accent" title={t('agents.connectors.signInTitle', { name: connector.name })}>
          <Stack gap="2">
            <Text size="sm">{t('agents.connectors.connecting')}</Text>
            <Link to={signInUrl} external>
              {t('agents.connectors.openSignIn')}
            </Link>
          </Stack>
        </Callout>
      )}
      <ActionBar label={t('agents.common.actions', { name: connector.name })} actions={actions} />
      <Switch
        label={t('agents.connectors.enabled')}
        description={t('agents.connectors.enabledDescription')}
        checked={toggle.isPending ? toggle.variables.enabled : connector.enabled}
        onChange={(enabled) => {
          toggle.mutate({ connector, enabled });
        }}
      />
      <ToolPermissionList
        label={t('agents.connectors.sheet.toolsLabel', { name: connector.name })}
        headingLevel={3}
        empty={t('agents.connectors.sheet.toolsEmpty')}
        groups={
          connector.tools.length === 0
            ? []
            : [
                {
                  id: connector.id,
                  title: t('agents.connectors.sheet.tools'),
                  items: connector.tools.map((tool) => toPermissionItem(tool, pending)),
                },
              ]
        }
        onChange={(toolId, permission) => {
          setPermission.mutate({ toolId, permission });
        }}
      />
    </Stack>
  );
}
