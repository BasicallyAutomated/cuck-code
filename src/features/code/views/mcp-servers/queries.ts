/**
 * MCP servers' server state (A5.3): the registry with the organisation's allowlist (Settings › MCP servers) and a
 * project's servers (the Code tab's panel), with their mutations; and an entry's credentials and sign-in (D9, D10:
 * names and states only, a secret's value is sent once and never read back). Every rule is the server's; a refusal is
 * a toast.
 */
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  McpOAuthConnection,
  McpRegistry,
  McpServerCredentials,
  ProjectMcpServers,
  SaveMcpServerRequest,
  SetMcpServerSecretRequest,
  UpdateMcpServerCredentialsRequest,
} from '../../../../api/contract/index.ts';
import type { ApiClient } from '../../../../api/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { t } from '../../../../copy/index.ts';
import { useToast } from '@cuckcode/ui';
import { CODE_QUERY_KEY } from '../../queries.ts';

export const MCP_REGISTRY_KEY = [...CODE_QUERY_KEY, 'mcp-servers', 'registry'] as const;
export const projectMcpKey = (projectId: string) => [...CODE_QUERY_KEY, 'mcp-servers', 'project', projectId] as const;

export const mcpRegistryQuery = (api: ApiClient) =>
  queryOptions({ queryKey: MCP_REGISTRY_KEY, queryFn: ({ signal }) => api.getMcpRegistry({ signal }) });

export const projectMcpQuery = (api: ApiClient, projectId: string) =>
  queryOptions({
    queryKey: projectMcpKey(projectId),
    queryFn: ({ signal }) => api.listProjectMcpServers(projectId, { signal }),
  });

export const credentialsKey = (serverId: string) =>
  [...CODE_QUERY_KEY, 'mcp-servers', 'credentials', serverId] as const;
export const connectionKey = (serverId: string) => [...CODE_QUERY_KEY, 'mcp-servers', 'connection', serverId] as const;

/** While a sign-in is open in another page, the state is asked again this often (until it changes or a while passes). */
const SIGN_IN_POLL_MS = 2_000;

export const credentialsQuery = (api: ApiClient, serverId: string) =>
  queryOptions({
    queryKey: credentialsKey(serverId),
    queryFn: ({ signal }) => api.getMcpServerCredentials(serverId, { signal }),
  });

export const connectionQuery = (api: ApiClient, serverId: string, waiting: boolean) =>
  queryOptions({
    queryKey: connectionKey(serverId),
    queryFn: ({ signal }) => api.getMcpConnection(serverId, { signal }),
    refetchInterval: (query) => (waiting && query.state.data?.status !== 'connected' ? SIGN_IN_POLL_MS : false),
  });

function useFailure(
  titleKey:
    | 'mcpServers.settings.saveFailed'
    | 'mcpServers.project.saveFailed'
    | 'mcpServers.credentials.saveFailed'
    | 'mcpServers.connection.failed',
) {
  const toast = useToast();
  return (error: unknown) => {
    toast.show({
      title: t(titleKey),
      description: t(`errors.code.${toApiErrorBody(error).code}`),
      tone: 'danger',
    });
  };
}

export function useCreateServer(onDone: () => void) {
  const { api } = useServices();
  const client = useQueryClient();
  const onError = useFailure('mcpServers.settings.saveFailed');
  return useMutation({
    mutationFn: (body: SaveMcpServerRequest) => api.createMcpServer(body),
    onSuccess: (entry) => {
      client.setQueryData<McpRegistry>(MCP_REGISTRY_KEY, (registry) =>
        registry === undefined ? registry : { ...registry, entries: [...registry.entries, entry] },
      );
      onDone();
    },
    onError,
  });
}

export function useDeleteServer() {
  const { api } = useServices();
  const client = useQueryClient();
  const onError = useFailure('mcpServers.settings.saveFailed');
  return useMutation({
    mutationFn: (serverId: string) => api.deleteMcpServer(serverId),
    onSuccess: (gone) => {
      client.setQueryData<McpRegistry>(MCP_REGISTRY_KEY, (registry) =>
        registry === undefined
          ? registry
          : { ...registry, entries: registry.entries.filter((entry) => entry.id !== gone.id) },
      );
    },
    onError,
  });
}

export function useSetAllowlist() {
  const { api } = useServices();
  const client = useQueryClient();
  const onError = useFailure('mcpServers.settings.saveFailed');
  return useMutation({
    mutationFn: (serverIds: readonly string[]) => api.updateMcpAllowlist({ serverIds }),
    onSuccess: (allowlist) => {
      client.setQueryData<McpRegistry>(MCP_REGISTRY_KEY, (registry) =>
        registry === undefined ? registry : { ...registry, allowlist },
      );
    },
    onError,
  });
}

export function useSetProjectServer(projectId: string) {
  const { api } = useServices();
  const client = useQueryClient();
  const onError = useFailure('mcpServers.project.saveFailed');
  return useMutation({
    mutationFn: ({ serverId, enabled }: { readonly serverId: string; readonly enabled: boolean }) =>
      api.setProjectMcpServer(projectId, serverId, { enabled }),
    onSuccess: (answer) => {
      client.setQueryData<ProjectMcpServers>(projectMcpKey(projectId), answer);
    },
    onError,
  });
}

function useCredentialsWrite<V>(
  serverId: string,
  write: (value: V) => Promise<McpServerCredentials>,
  onDone?: () => void,
) {
  const client = useQueryClient();
  const onError = useFailure('mcpServers.credentials.saveFailed');
  return useMutation({
    mutationFn: write,
    onSuccess: (answer) => {
      client.setQueryData<McpServerCredentials>(credentialsKey(serverId), answer);
      onDone?.();
    },
    onError,
  });
}

export function useUpdateCredentials(serverId: string) {
  const { api } = useServices();
  return useCredentialsWrite(serverId, (body: UpdateMcpServerCredentialsRequest) =>
    api.updateMcpServerCredentials(serverId, body),
  );
}

export function useSetSecret(serverId: string, onDone?: () => void) {
  const { api } = useServices();
  return useCredentialsWrite(
    serverId,
    (body: SetMcpServerSecretRequest) => api.setMcpServerSecret(serverId, body),
    onDone,
  );
}

export function useDeleteSecret(serverId: string) {
  const { api } = useServices();
  return useCredentialsWrite(serverId, (name: string) => api.deleteMcpServerSecret(serverId, name));
}

/** Starts a sign-in and opens the sign-in server's page; `onOpened` starts the screen's wait. */
export function useStartSignIn(serverId: string, onOpened: () => void) {
  const { api, platform } = useServices();
  const client = useQueryClient();
  const failed = useFailure('mcpServers.connection.failed');
  return useMutation({
    mutationFn: () => api.startMcpOAuth(serverId, {}),
    onSuccess: (start) => {
      void platform.openExternal(start.authorizationUrl);
      onOpened();
    },
    onError: (error: unknown) => {
      failed(error);
      // The server keeps what went wrong, in words, on the connection: show it.
      void client.invalidateQueries({ queryKey: connectionKey(serverId) });
    },
  });
}

export function useDisconnect(serverId: string) {
  const { api } = useServices();
  const client = useQueryClient();
  const onError = useFailure('mcpServers.connection.failed');
  return useMutation({
    mutationFn: () => api.disconnectMcpServer(serverId),
    onSuccess: (answer) => {
      client.setQueryData<McpOAuthConnection>(connectionKey(serverId), answer);
    },
    onError,
  });
}
