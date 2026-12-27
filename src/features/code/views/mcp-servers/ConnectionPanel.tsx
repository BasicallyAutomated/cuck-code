/**
 * A remote MCP server's OAuth sign-in (D10), on its Settings card: the state (connected, expired, needs a sign-in, or
 * failed, with the server's own words), whose sign-in it is (yours, or the app's for its projects), which projects use
 * it, and Connect / Reconnect / Disconnect. Connect opens the sign-in server's page; the state is asked again every
 * few seconds until it changes. No token is ever shown or held here.
 */
import { useQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import type { McpConnectionStatus, McpOAuthConnection, McpServerEntry } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toAsyncState } from '../../../../app/shell/index.ts';
import { t } from '../../../../copy/index.ts';
import { Badge, Button, Inline, Stack, StateView, Text, useConfirm, type Tone } from '@cuckcode/ui';
import { connectionQuery, useDisconnect, useStartSignIn } from './queries.ts';

const TONE: Readonly<Record<McpConnectionStatus, Tone>> = {
  connected: 'success',
  expired: 'warning',
  needs_sign_in: 'neutral',
  error: 'danger',
};

export function ConnectionBadge({ status }: { readonly status: McpConnectionStatus }) {
  return <Badge tone={TONE[status]}>{t(`mcpServers.connection.status.${status}`)}</Badge>;
}

export function ConnectionPanel({ entry }: { readonly entry: McpServerEntry }) {
  const { api } = useServices();
  const [waiting, setWaiting] = useState(false);
  const query = useQuery(connectionQuery(api, entry.id, waiting));
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <StateView
      state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
      label={t('mcpServers.connection.regionLabel')}
      errorTitle={t('mcpServers.connection.loadFailed')}
    >
      {(connection) => (
        <Connection
          entry={entry}
          connection={connection}
          waiting={waiting && connection.status !== 'connected'}
          onWaiting={() => {
            setWaiting(true);
          }}
        />
      )}
    </StateView>
  );
}

function Connection({
  entry,
  connection,
  waiting,
  onWaiting,
}: {
  readonly entry: McpServerEntry;
  readonly connection: McpOAuthConnection;
  readonly waiting: boolean;
  readonly onWaiting: () => void;
}) {
  const confirm = useConfirm();
  const start = useStartSignIn(entry.id, onWaiting);
  const disconnect = useDisconnect(entry.id);
  const signedIn = connection.status !== 'needs_sign_in';
  const names = connection.usedBy.map((project) => project.name).join(', ');
  return (
    <Stack gap="2">
      <Inline gap="2" align="center" wrap>
        <ConnectionBadge status={connection.status} />
        <Text size="sm" tone="muted">
          {t(`mcpServers.connection.owner.${connection.owner}`)}
        </Text>
      </Inline>
      {connection.error === null ? null : (
        <Text size="sm" tone="danger">
          {t('mcpServers.connection.error', { message: connection.error })}
        </Text>
      )}
      <Stack role="status">
        {waiting ? (
          <Text size="sm" tone="muted">
            {t('mcpServers.connection.waiting')}
          </Text>
        ) : null}
      </Stack>
      <Text size="sm" tone="muted">
        {names === '' ? t('mcpServers.connection.usedByNone') : t('mcpServers.connection.usedBy', { names })}
      </Text>
      {connection.canChange ? (
        <Inline gap="2" wrap>
          <Button
            size="sm"
            variant={signedIn ? 'secondary' : 'primary'}
            loading={start.isPending}
            onClick={() => {
              start.mutate();
            }}
          >
            {signedIn ? t('mcpServers.connection.reconnect') : t('mcpServers.connection.connect')}
          </Button>
          {signedIn ? (
            <Button
              size="sm"
              variant="ghost"
              loading={disconnect.isPending}
              onClick={() => {
                void confirm({
                  title: t('mcpServers.connection.disconnectConfirm.title', { name: entry.title }),
                  description: t('mcpServers.connection.disconnectConfirm.description'),
                  confirmLabel: t('mcpServers.connection.disconnectConfirm.confirm'),
                  tone: 'danger',
                }).then((yes) => {
                  if (yes) disconnect.mutate();
                });
              }}
            >
              {t('mcpServers.connection.disconnect')}
            </Button>
          ) : null}
        </Inline>
      ) : null}
    </Stack>
  );
}
