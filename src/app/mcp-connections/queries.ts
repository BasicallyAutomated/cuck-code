/**
 * Settings › Claude Code connections: its server state (the person's connections and the app's rule) and its
 * mutations. No re-authentication gate (L.11: the one local person has no sign-in to repeat).
 */
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  ApiErrorCode,
  McpConnection,
  McpConnectionList,
  McpConnectionPatch,
  McpPolicy,
} from '../../api/contract/index.ts';
import type { ApiClient } from '../../api/index.ts';
import { useServices } from '../services.ts';
import { toApiErrorBody } from '../shell/index.ts';
import { t } from '../../copy/index.ts';
import { useToast } from '@cuckcode/ui';

export const MCP_KEYS = {
  connections: ['mcp-connections', 'connections'] as const,
  policy: ['mcp-connections', 'policy'] as const,
} as const;

export const mcpConnectionsQuery = (api: ApiClient) =>
  queryOptions({ queryKey: MCP_KEYS.connections, queryFn: ({ signal }) => api.listMcpConnections({ signal }) });

export const mcpPolicyQuery = (api: ApiClient) =>
  queryOptions({ queryKey: MCP_KEYS.policy, queryFn: ({ signal }) => api.getMcpPolicy({ signal }) });

const errorCopyKey = (code: ApiErrorCode): `errors.code.${ApiErrorCode}` => `errors.code.${code}`;

/** Puts the server's answer for one connection into the cached list (or takes it out: `null`). */
function writeConnection(list: McpConnectionList | undefined, id: string, next: McpConnection | null) {
  if (list === undefined) return list;
  const others = list.connections.filter((connection) => connection.id !== id);
  return { ...list, connections: next === null ? others : list.connections.map((c) => (c.id === id ? next : c)) };
}

function useFailureToast() {
  const toast = useToast();
  return (error: unknown) => {
    toast.show({
      title: t('mcpConnections.saveFailed'),
      description: t(errorCopyKey(toApiErrorBody(error).code)),
      tone: 'danger',
    });
  };
}

/** Changes a connection. */
export function useUpdateConnection() {
  const { api } = useServices();
  const client = useQueryClient();
  const onError = useFailureToast();
  return useMutation({
    mutationFn: ({ id, patch }: { readonly id: string; readonly patch: McpConnectionPatch }) =>
      api.updateMcpConnection(id, patch),
    onSuccess: (connection) => {
      client.setQueryData<McpConnectionList>(MCP_KEYS.connections, (list) =>
        writeConnection(list, connection.id, connection),
      );
    },
    onError,
  });
}

export function useRevokeConnection() {
  const { api } = useServices();
  const client = useQueryClient();
  const onError = useFailureToast();
  return useMutation({
    mutationFn: (id: string) => api.revokeMcpConnection(id),
    onSuccess: (gone) => {
      client.setQueryData<McpConnectionList>(MCP_KEYS.connections, (list) => writeConnection(list, gone.id, null));
    },
    onError,
  });
}

export function useSetPolicy() {
  const { api } = useServices();
  const client = useQueryClient();
  const onError = useFailureToast();
  return useMutation({
    mutationFn: (forbidWrites: boolean) => api.setMcpPolicy({ forbidWrites }),
    onSuccess: (policy: McpPolicy) => {
      client.setQueryData(MCP_KEYS.policy, policy);
      // The list's "writes forbidden" follows the rule.
      void client.invalidateQueries({ queryKey: MCP_KEYS.connections });
    },
    onError,
  });
}
