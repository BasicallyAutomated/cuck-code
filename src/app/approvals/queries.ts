/**
 * Approvals' server state, shared by everything that shows an approval request: the center (src/features/approvals),
 * its nav badge and the shell's inbox button, the chat's `approval_request` cards and the mail send gate. One place
 * owns each key and request, so deciding a request anywhere updates it everywhere (`refreshApprovals`). Light on
 * purpose (no React, no copy): the approvals manifest is part of the entry chunk.
 */
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import type { ApprovalRequest, Id, ListApprovalsQuery } from '../../api/contract/index.ts';
import type { ApiClient } from '../../api/index.ts';

/** Every approvals query starts with this key. */
export const APPROVALS_KEY = ['approvals'] as const;
export const APPROVAL_COUNTS_KEY = [...APPROVALS_KEY, 'counts'] as const;
const LIST_KEY = [...APPROVALS_KEY, 'list'] as const;
const ONE_KEY = [...APPROVALS_KEY, 'one'] as const;
const POLICIES_KEY = [...APPROVALS_KEY, 'policies'] as const;
const ROUTING_KEY = [...APPROVALS_KEY, 'routing'] as const;

/** How many records one page of the center asks for. */
export const APPROVALS_PAGE_LIMIT = 100;

/**
 * The contract's `APPROVALS_RESOURCE` and `approvalResource` prefix as plain strings: the manifest must not pull the
 * contract's runtime into the entry chunk. tests/unit/features/approvals/model.test.ts pins them to the contract's.
 */
export const APPROVALS_RESOURCES = 'approvals';
export const APPROVAL_RESOURCE_PREFIX = 'approval:';
/** The notification subject kind of a request (`APPROVAL_SUBJECT_KIND`). */
export const APPROVAL_SUBJECT = 'approval';

/** A realtime `resource.changed` that concerns approvals. */
export const isApprovalsResource = (resource: string): boolean =>
  resource === APPROVALS_RESOURCES || resource.startsWith(APPROVAL_RESOURCE_PREFIX);

export type ApprovalFilters = Omit<ListApprovalsQuery, 'limit' | 'before' | 'after'>;

/** A list of requests (the center's: pending, everyone's it may see, oldest first). */
export function approvalsQuery(api: ApiClient, filters: ApprovalFilters = { state: 'pending' }) {
  return queryOptions({
    queryKey: [...LIST_KEY, filters] as const,
    queryFn: ({ signal }) => api.listApprovals({ limit: APPROVALS_PAGE_LIMIT, ...filters }, { signal }),
  });
}

/** The rail's count, the inbox button's and the center's summary. */
export function approvalCountsQuery(api: ApiClient) {
  return queryOptions({
    queryKey: APPROVAL_COUNTS_KEY,
    queryFn: ({ signal }) => api.getApprovalCounts({ signal }),
  });
}

/** One request's key. */
export const approvalKey = (approvalId: Id) => [...ONE_KEY, approvalId] as const;

/** One request, as fresh as the server has it (a chat part's copy is a snapshot; this follows it). */
export function approvalQuery(api: ApiClient, approvalId: Id) {
  return queryOptions({
    queryKey: approvalKey(approvalId),
    queryFn: ({ signal }) => api.getApproval(approvalId, { signal }),
  });
}

export function trustPoliciesQuery(api: ApiClient) {
  return queryOptions({
    queryKey: POLICIES_KEY,
    queryFn: ({ signal }) => api.listTrustPolicies({ signal }),
  });
}

export function approvalRoutingQuery(api: ApiClient) {
  return queryOptions({
    queryKey: ROUTING_KEY,
    queryFn: ({ signal }) => api.getApprovalRouting({ signal }),
  });
}

/** Puts a request the server answered into the cache (its own entry; the lists and counts refetch). */
export function storeApproval(queryClient: QueryClient, approval: ApprovalRequest): Promise<void> {
  queryClient.setQueryData<ApprovalRequest>(approvalKey(approval.id), approval);
  return refreshApprovals(queryClient);
}

/** Refetches the requests, the lists and the counts on screen (not the policies or the routing). */
export function refreshApprovals(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({
    queryKey: APPROVALS_KEY,
    predicate: (query) => query.queryKey[1] !== POLICIES_KEY[1] && query.queryKey[1] !== ROUTING_KEY[1],
  });
}
