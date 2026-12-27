/**
 * Deciding approval requests, the same way everywhere (the center, the chat's cards, the inbox): one decision
 * (`respondToApproval`) or several (`respondToApprovals`, low risk only). The answer goes into the cache, and the lists
 * and counts refetch. There is no re-authentication gate (L.11: the app is one person with no sign-in to repeat), so
 * `dialog` is always null; callers still render it, which keeps their shape if a confirmation step comes back.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, type ReactNode } from 'react';
import type { ApprovalBatchResult, ApprovalEffect, ApprovalRequest } from '../../api/contract/index.ts';
import { toRespondToApproval, type ApprovalDecisionDraft } from '@cuckcode/ui';
import { useServices } from '../services.ts';
import { isApprovalsResource, refreshApprovals, storeApproval } from './queries.ts';

export interface ApprovalDecider {
  /**
   * Sends one decision (an ApprovalDecisionHandler: the card shows "Sending", then the outcome, or the error with Try
   * again). Resolves with the request as decided (null is kept in the type for a future confirmation step).
   */
  readonly decide: (draft: ApprovalDecisionDraft) => Promise<ApprovalRequest | null>;
  /** One decision for several requests (the server refuses bulk approval of anything but low risk). */
  readonly decideMany: (
    requests: readonly ApprovalRequest[],
    effect: ApprovalEffect,
    comment?: string,
  ) => Promise<ApprovalBatchResult | null>;
  readonly dialog: ReactNode;
}

export function useDecideApproval(): ApprovalDecider {
  const { api } = useServices();
  const queryClient = useQueryClient();

  const decide = useCallback(
    async (draft: ApprovalDecisionDraft): Promise<ApprovalRequest | null> => {
      try {
        const approval = await api.respondToApproval(draft.approvalId, toRespondToApproval(draft));
        await storeApproval(queryClient, approval);
        return approval;
      } catch (error) {
        // A stale or already decided request: show it as it is now (the card then says who decided).
        void refreshApprovals(queryClient);
        throw error;
      }
    },
    [api, queryClient],
  );

  const decideMany = useCallback(
    async (
      requests: readonly ApprovalRequest[],
      effect: ApprovalEffect,
      comment?: string,
    ): Promise<ApprovalBatchResult | null> => {
      try {
        return await api.respondToApprovals({
          items: requests.map((request) => ({ id: request.id, argsHash: request.argsHash })),
          effect,
          ...(comment === undefined || comment === '' ? {} : { comment }),
        });
      } finally {
        void refreshApprovals(queryClient);
      }
    },
    [api, queryClient],
  );

  return { decide, decideMany, dialog: null };
}

/**
 * Keeps approvals on screen live: a realtime `resource.changed` for a request or the lists (another device decided,
 * a new request came in, one expired) refetches them; a resync refetches everything.
 */
export function useApprovalsLive(enabled = true): void {
  const { api } = useServices();
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!enabled) return undefined;
    return api.subscribe((event) => {
      if (
        event.type === 'realtime.resync' ||
        (event.type === 'resource.changed' && isApprovalsResource(event.resource))
      ) {
        void refreshApprovals(queryClient);
      }
    });
  }, [api, queryClient, enabled]);
}
