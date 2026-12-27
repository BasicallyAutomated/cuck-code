/**
 * The Code tab's MCP panel (A5.3): the registry's servers this project can turn on, each with why it cannot be used
 * when it cannot (not on the organisation's allowlist, the wrong level, the project's network off), and what the
 * project's own .mcp.json suggests. A suggestion is never connected by itself: it is registered in Settings › MCP
 * servers first. A remote server's sign-in state shows beside it (connected, expired, needs a sign-in, failed); it is
 * connected in Settings › MCP servers. The server enforces every rule; this panel only says them.
 */
import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { ProjectMcpServer, ProjectMcpServers } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Badge, Callout, Heading, ListRow, RowList, ScrollArea, Stack, StateView, Switch, Text } from '@cuckcode/ui';
import { useWorkspace } from '../../state/workspace.ts';
import { ConnectionBadge } from './ConnectionPanel.tsx';
import { entryMeta } from './meta.ts';
import { connectionQuery, projectMcpQuery, useSetProjectServer } from './queries.ts';

export function ProjectPanel() {
  const { project } = useWorkspace();
  return <ProjectServers projectId={project.id} />;
}

/** The panel's body for one project (what the panel's tests render without a workspace). */
export function ProjectServers({ projectId }: { readonly projectId: string }) {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery(projectMcpQuery(api, projectId));
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <ScrollArea label={t('mcpServers.project.regionLabel')} focusable>
      <Stack gap="4">
        <Text tone="muted">{t('mcpServers.project.intro')}</Text>
        <StateView
          state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
          label={t('mcpServers.project.regionLabel')}
          isEmpty={(data) => data.servers.length === 0 && data.suggestions.length === 0}
          empty={{
            icon: 'connector',
            title: t('mcpServers.project.empty.title'),
            description: t('mcpServers.project.empty.description'),
          }}
          errorTitle={t('mcpServers.project.errorTitle')}
        >
          {(data) => <Servers projectId={projectId} data={data} />}
        </StateView>
      </Stack>
    </ScrollArea>
  );
}

function Servers({ projectId, data }: { readonly projectId: string; readonly data: ProjectMcpServers }) {
  const t = useCopy();
  return (
    <Stack gap="4">
      {data.networkOff ? <Callout tone="warning">{t('mcpServers.project.networkOff')}</Callout> : null}
      {data.canChange ? null : (
        <Text size="sm" tone="muted">
          {t('mcpServers.project.readOnly')}
        </Text>
      )}
      <Stack gap="3">
        {data.servers.map((server) => (
          <ServerRow key={server.entry.id} projectId={projectId} server={server} canChange={data.canChange} />
        ))}
      </Stack>
      {data.suggestions.length === 0 ? null : (
        <Stack gap="2">
          <Heading level={3} size="xs">
            {t('mcpServers.project.suggestionsTitle')}
          </Heading>
          <Text size="sm" tone="muted">
            {t('mcpServers.project.suggestionsIntro')}
          </Text>
          <RowList label={t('mcpServers.project.suggestionsTitle')}>
            {data.suggestions.map((suggestion) => (
              <ListRow
                key={suggestion.name}
                title={suggestion.name}
                titleMono
                description={suggestion.command ?? suggestion.url ?? ''}
                meta={[{ id: 'source', label: t('mcpServers.project.suggestion', { source: suggestion.source }) }]}
                badges={
                  <Badge tone={suggestion.registered ? 'success' : 'neutral'}>
                    {suggestion.registered ? t('mcpServers.project.registered') : t('mcpServers.project.notRegistered')}
                  </Badge>
                }
              />
            ))}
          </RowList>
        </Stack>
      )}
    </Stack>
  );
}

function ServerRow({
  projectId,
  server,
  canChange,
}: {
  readonly projectId: string;
  readonly server: ProjectMcpServer;
  readonly canChange: boolean;
}) {
  const t = useCopy();
  const set = useSetProjectServer(projectId);
  const { entry, blocked } = server;
  return (
    <Stack gap="2">
      <ListRow
        as="div"
        title={entry.title}
        meta={entryMeta(entry, t)}
        {...(entry.transport === 'http' && server.enabled ? { badges: <SignInState serverId={entry.id} /> } : {})}
      />
      <Switch
        label={t('mcpServers.project.enabled')}
        {...(blocked === null ? {} : { description: t(`mcpServers.project.blocked.${blocked}`) })}
        checked={server.enabled}
        // Turning one off is always possible; turning one on only when the rules would let a session use it.
        disabled={!canChange || set.isPending || (!server.enabled && blocked !== null && blocked !== 'network-off')}
        onChange={(enabled) => {
          set.mutate({ serverId: entry.id, enabled });
        }}
      />
    </Stack>
  );
}

/** A remote server's sign-in state (nothing while it loads or when it cannot be read). */
function SignInState({ serverId }: { readonly serverId: string }) {
  const { api } = useServices();
  const query = useQuery(connectionQuery(api, serverId, false));
  return query.data === undefined ? null : <ConnectionBadge status={query.data.status} />;
}
