/**
 * Settings › Claude Code connections (A4e.1, A4e.7): the person's MCP connections, each with what it reaches and the
 * write scopes it holds (off until turned on; a claude.ai connection never takes one), and the app's rule that forbids
 * write scopes. The server enforces all of it.
 */
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useCallback, useState } from 'react';
import {
  MCP_WRITE_SCOPES,
  type McpConnection,
  type McpConnectionList,
  type McpWriteScope,
} from '../../api/contract/index.ts';
import { useServices } from '../services.ts';
import { formatCount, pluralForm, toAsyncState } from '../shell/index.ts';
import { t } from '../../copy/index.ts';
import {
  Button,
  Callout,
  Card,
  CopyField,
  Heading,
  Inline,
  ListRow,
  Stack,
  StateView,
  Switch,
  Text,
  useConfirm,
  type MetaItem,
} from '@cuckcode/ui';
import { CLIENT_KEYS, SCOPE_KEYS } from './copy-keys.ts';
import {
  mcpConnectionsQuery,
  mcpPolicyQuery,
  useRevokeConnection,
  useSetPolicy,
  useUpdateConnection,
} from './queries.ts';

/** The add dialog (and its form kit) loads the first time it opens. */
const AddConnectionDialog = lazy(() =>
  import('./AddConnectionDialog.tsx').then((module) => ({ default: module.AddConnectionDialog })),
);

export function Component() {
  const { api } = useServices();
  const query = useQuery(mcpConnectionsQuery(api));
  const [adding, setAdding] = useState(false);
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <Stack gap="6">
      <Text size="sm" tone="muted">
        {t('mcpConnections.intro')}
      </Text>
      <Inline justify="end">
        <Button
          icon="plus"
          onClick={() => {
            setAdding(true);
          }}
        >
          {t('mcpConnections.add')}
        </Button>
      </Inline>
      <StateView
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('mcpConnections.regionLabel')}
        isEmpty={(data) => data.connections.length === 0}
        empty={{
          icon: 'apiKey',
          title: t('mcpConnections.empty.title'),
          description: t('mcpConnections.empty.description'),
        }}
        errorTitle={t('mcpConnections.errorTitle')}
      >
        {(data) => <Connections list={data} />}
      </StateView>
      <Policy />
      <Suspense fallback={null}>
        {adding ? (
          <AddConnectionDialog
            onClose={() => {
              setAdding(false);
            }}
          />
        ) : null}
      </Suspense>
    </Stack>
  );
}

function Connections({ list }: { readonly list: McpConnectionList }) {
  return (
    <Stack gap="4">
      <CopyField
        label={t('mcpConnections.endpointLabel')}
        description={t('mcpConnections.endpointDescription')}
        value={list.endpointUrl}
      />
      {list.writesForbidden ? <Callout tone="warning">{t('mcpConnections.writesForbidden')}</Callout> : null}
      <Stack gap="4">
        {list.connections.map((connection) => (
          <ConnectionCard key={connection.id} connection={connection} forbidden={list.writesForbidden} />
        ))}
      </Stack>
    </Stack>
  );
}

function metaOf(connection: McpConnection): MetaItem[] {
  const scopes = connection.writeScopes.length;
  return [
    { id: 'client', label: t(CLIENT_KEYS[connection.client]) },
    {
      id: 'scopes',
      label:
        scopes === 0
          ? t('mcpConnections.readOnly')
          : t(`mcpConnections.canChange.${pluralForm(scopes)}`, { count: formatCount(scopes) }),
    },
    {
      id: 'projects',
      label:
        connection.projectIds.length === 0
          ? t('mcpConnections.allProjects')
          : t(`mcpConnections.projects.${pluralForm(connection.projectIds.length)}`, {
              count: formatCount(connection.projectIds.length),
            }),
    },
    connection.lastUsedAt === null
      ? { id: 'used', label: t('mcpConnections.neverUsed') }
      : { id: 'used', label: t('mcpConnections.lastUsed'), time: connection.lastUsedAt },
  ];
}

function ConnectionCard({
  connection,
  forbidden,
}: {
  readonly connection: McpConnection;
  readonly forbidden: boolean;
}) {
  const confirm = useConfirm();
  const update = useUpdateConnection();
  const revoke = useRevokeConnection();
  const readOnlyForGood = connection.client === 'claude-ai';
  const toggle = (scope: McpWriteScope, on: boolean) => {
    const next = on
      ? [...connection.writeScopes, scope]
      : connection.writeScopes.filter((candidate) => candidate !== scope);
    update.mutate({ id: connection.id, patch: { writeScopes: next } });
  };
  return (
    <Card variant="outline" label={t('mcpConnections.dataName', { name: connection.label })}>
      <Stack gap="3">
        <ListRow
          as="div"
          title={connection.label}
          meta={metaOf(connection)}
          trailing={
            <Button
              size="sm"
              variant="secondary"
              loading={revoke.isPending}
              onClick={() => {
                void confirm({
                  title: t('mcpConnections.revokeConfirm.title', { label: connection.label }),
                  description: t('mcpConnections.revokeConfirm.description'),
                  confirmLabel: t('mcpConnections.revokeConfirm.confirm'),
                  tone: 'danger',
                }).then((yes) => {
                  if (yes) revoke.mutate(connection.id);
                });
              }}
            >
              {t('mcpConnections.revoke')}
            </Button>
          }
        />
        {readOnlyForGood ? (
          <Text size="sm" tone="muted">
            {t('mcpConnections.alwaysReadOnly')}
          </Text>
        ) : (
          <Stack gap="2">
            <Heading level={4} size="xs">
              {t('mcpConnections.scopes.title', { label: connection.label })}
            </Heading>
            <Text size="sm" tone="muted">
              {t('mcpConnections.scopes.description')}
            </Text>
            {MCP_WRITE_SCOPES.map((scope) => (
              <Switch
                key={scope}
                label={t(SCOPE_KEYS[scope].label)}
                description={t(SCOPE_KEYS[scope].description)}
                checked={connection.writeScopes.includes(scope)}
                disabled={update.isPending || (forbidden && !connection.writeScopes.includes(scope))}
                onChange={(on) => {
                  toggle(scope, on);
                }}
              />
            ))}
          </Stack>
        )}
      </Stack>
    </Card>
  );
}

function Policy() {
  const { api } = useServices();
  // The one local person manages the app (L.11): the rule is theirs to set.
  const policy = useQuery(mcpPolicyQuery(api));
  const set = useSetPolicy();
  if (policy.data === undefined) return null;
  return (
    <Stack gap="2">
      <Heading level={3} size="sm">
        {t('mcpConnections.policy.title')}
      </Heading>
      <Switch
        label={t('mcpConnections.policy.toggle')}
        description={t('mcpConnections.policy.description')}
        checked={policy.data.forbidWrites}
        disabled={set.isPending}
        onChange={(on) => {
          set.mutate(on);
        }}
      />
    </Stack>
  );
}
