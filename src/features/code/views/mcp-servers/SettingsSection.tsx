/**
 * Settings › MCP servers (A5.3): the registry this person sees (the server's own entries, the current organisation's
 * and their own), adding and deleting the ones they may change, and, for whoever manages the organisation, its
 * ALLOWLIST: the entries its projects may turn on. Each project turns servers on in the Code tab's MCP panel. Each
 * card opens the entry's secrets and sign-in settings (D9, write-only values) and, for a remote server, shows its
 * OAuth sign-in with Connect / Reconnect / Disconnect (D10). The server enforces every rule; the screen only hides
 * what a person may not do.
 */
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useCallback, useState } from 'react';
import type { McpRegistry, McpServerEntry } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toAsyncState } from '../../../../app/shell/index.ts';
import { t } from '../../../../copy/index.ts';
import { Button, Card, Heading, Inline, ListRow, Stack, StateView, Switch, Text, useConfirm } from '@cuckcode/ui';
import { ConnectionPanel } from './ConnectionPanel.tsx';
import { entryMeta } from './meta.ts';
import { mcpRegistryQuery, useDeleteServer, useSetAllowlist } from './queries.ts';

/** The add dialog (and its form kit) loads the first time it opens. */
const AddServerDialog = lazy(() =>
  import('./AddServerDialog.tsx').then((module) => ({ default: module.AddServerDialog })),
);
const CredentialsDialog = lazy(() =>
  import('./CredentialsDialog.tsx').then((module) => ({ default: module.CredentialsDialog })),
);

export function Component() {
  const { api } = useServices();
  const query = useQuery(mcpRegistryQuery(api));
  const [adding, setAdding] = useState(false);
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const canAdd = query.data === undefined || Object.values(query.data.canWrite).some(Boolean);
  return (
    <Stack gap="6">
      <Text size="sm" tone="muted">
        {t('mcpServers.settings.intro')}
      </Text>
      {canAdd ? (
        <Inline justify="end">
          <Button
            icon="plus"
            onClick={() => {
              setAdding(true);
            }}
          >
            {t('mcpServers.settings.add')}
          </Button>
        </Inline>
      ) : null}
      <StateView
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('mcpServers.settings.regionLabel')}
        isEmpty={(data) => data.entries.length === 0}
        empty={{
          icon: 'connector',
          title: t('mcpServers.settings.empty.title'),
          description: t('mcpServers.settings.empty.description'),
        }}
        errorTitle={t('mcpServers.settings.errorTitle')}
      >
        {(data) => <Registry registry={data} />}
      </StateView>
      <Suspense fallback={null}>
        {adding && query.data !== undefined ? (
          <AddServerDialog
            canWrite={query.data.canWrite}
            onClose={() => {
              setAdding(false);
            }}
          />
        ) : null}
      </Suspense>
    </Stack>
  );
}

function Registry({ registry }: { readonly registry: McpRegistry }) {
  const { allowlist } = registry;
  return (
    <Stack gap="4">
      {allowlist.orgId === null ? null : (
        <Stack gap="1">
          <Heading level={3} size="sm">
            {t('mcpServers.settings.allowlistTitle')}
          </Heading>
          <Text size="sm" tone="muted">
            {allowlist.canChange ? t('mcpServers.settings.allowlistIntro') : t('mcpServers.settings.allowlistReadOnly')}
          </Text>
        </Stack>
      )}
      {registry.entries.map((entry) => (
        <EntryCard key={entry.id} entry={entry} registry={registry} />
      ))}
    </Stack>
  );
}

function EntryCard({ entry, registry }: { readonly entry: McpServerEntry; readonly registry: McpRegistry }) {
  const confirm = useConfirm();
  const remove = useDeleteServer();
  const setAllowlist = useSetAllowlist();
  const [credentials, setCredentials] = useState(false);
  const { allowlist } = registry;
  // An allowlist names the server's own entries and the organisation's, never a person's.
  const listable = allowlist.orgId !== null && entry.level !== 'personal';
  const allowed = allowlist.serverIds.includes(entry.id);
  return (
    <Card variant="outline" label={t('mcpServers.dataName', { name: entry.title })}>
      <Stack gap="3">
        <ListRow
          as="div"
          title={entry.title}
          {...(entry.description === '' ? {} : { description: entry.description })}
          meta={entryMeta(entry, t)}
          trailing={
            entry.canChange ? (
              <Button
                size="sm"
                variant="secondary"
                loading={remove.isPending}
                onClick={() => {
                  void confirm({
                    title: t('mcpServers.settings.deleteConfirm.title', { name: entry.title }),
                    description: t('mcpServers.settings.deleteConfirm.description'),
                    confirmLabel: t('mcpServers.settings.deleteConfirm.confirm'),
                    tone: 'danger',
                  }).then((yes) => {
                    if (yes) remove.mutate(entry.id);
                  });
                }}
              >
                {t('mcpServers.settings.delete')}
              </Button>
            ) : undefined
          }
        />
        {entry.transport === 'http' ? <ConnectionPanel entry={entry} /> : null}
        <Inline>
          <Button
            size="sm"
            variant="secondary"
            icon="security"
            onClick={() => {
              setCredentials(true);
            }}
          >
            {t('mcpServers.credentials.open')}
          </Button>
        </Inline>
        <Suspense fallback={null}>
          {credentials ? (
            <CredentialsDialog
              entry={entry}
              onClose={() => {
                setCredentials(false);
              }}
            />
          ) : null}
        </Suspense>
        {listable ? (
          <Switch
            label={t('mcpServers.settings.allowed')}
            description={t('mcpServers.settings.allowedDescription')}
            checked={allowed}
            disabled={!allowlist.canChange || setAllowlist.isPending}
            onChange={(on) => {
              setAllowlist.mutate(
                on
                  ? [...allowlist.serverIds, entry.id]
                  : allowlist.serverIds.filter((serverId) => serverId !== entry.id),
              );
            }}
          />
        ) : null}
      </Stack>
    </Card>
  );
}
