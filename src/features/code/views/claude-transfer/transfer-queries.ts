/** Transfer from Claude Code's server state: a project's transfers and the newest one's handoffs. */
import { queryOptions } from '@tanstack/react-query';
import type { ApiClient } from '../../../../api/index.ts';
import { CODE_QUERY_KEY } from '../../queries.ts';

export const claudeTransfersKey = (projectId: string) => [...CODE_QUERY_KEY, 'claude-transfers', projectId] as const;

export function claudeTransfersQuery(api: ApiClient, projectId: string) {
  return queryOptions({
    queryKey: claudeTransfersKey(projectId),
    queryFn: ({ signal }) => api.listClaudeTransfers(projectId, { signal }),
  });
}

export function claudeHandoffsQuery(api: ApiClient, projectId: string, transferId: string) {
  return queryOptions({
    queryKey: [...claudeTransfersKey(projectId), transferId, 'handoffs'] as const,
    queryFn: ({ signal }) => api.listClaudeHandoffs(projectId, transferId, { signal }),
  });
}
