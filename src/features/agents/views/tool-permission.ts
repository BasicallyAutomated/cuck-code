/**
 * Setting a tool's permission (allow / ask / never), shared by the tool registry and a connector's sheet: the
 * control shows the asked-for value while the request runs (pending, from useMutationState), and the answer lands in
 * the registry and in its connector's record.
 */
import { useMutationState } from '@tanstack/react-query';
import type { ConnectorDetails, Id, ToolInfo, ToolList, ToolPermission } from '../../../api/contract/index.ts';
import type { ToolPermissionItem } from '@cuckcode/ui';
import { AGENTS_KEYS } from '../queries.ts';
import { useAgentMutation } from '../use-agents.ts';

const PERMISSION_KEY = ['agents', 'tools', 'permission'] as const;

interface PermissionChange {
  readonly toolId: Id;
  readonly permission: ToolPermission;
}

export function useSetToolPermission() {
  return useAgentMutation({
    mutationKey: PERMISSION_KEY,
    run: (api, { toolId, permission }: PermissionChange) => api.setToolPermission(toolId, { permission }),
    onSuccess: (tool, _vars, client) => {
      client.setQueryData<ToolList>(AGENTS_KEYS.tools, (data) =>
        data === undefined ? data : { tools: data.tools.map((item) => (item.id === tool.id ? tool : item)) },
      );
      if (tool.source.kind === 'connector') {
        client.setQueryData<ConnectorDetails>(AGENTS_KEYS.connector(tool.source.connectorId), (data) =>
          data === undefined ? data : { ...data, tools: data.tools.map((item) => (item.id === tool.id ? tool : item)) },
        );
      }
    },
  });
}

/** Tool id → the permission its unanswered request asked for. */
export function usePendingPermissions(): ReadonlyMap<Id, ToolPermission> {
  const pending = useMutationState({
    filters: { mutationKey: PERMISSION_KEY, status: 'pending' },
    select: (mutation) => mutation.state.variables as PermissionChange | undefined,
  });
  return new Map(
    pending.flatMap((change) => (change === undefined ? [] : [[change.toolId, change.permission] as const])),
  );
}

/** A tool as a ToolPermissionList row, with the pending value overlaid. */
export function toPermissionItem(tool: ToolInfo, pending: ReadonlyMap<Id, ToolPermission>): ToolPermissionItem {
  const asked = pending.get(tool.id);
  return {
    id: tool.id,
    title: tool.title,
    name: tool.name,
    description: tool.description,
    readOnly: tool.readOnly,
    permission: asked ?? tool.permission,
    ...(asked === undefined ? {} : { pending: true }),
  };
}
