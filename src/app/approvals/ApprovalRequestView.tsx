/**
 * One approval request, decided in place: a `plan` preview draws the PlanApprovalCard (`chat.researchRuns`; off, the
 * generic card), anything else the ActionApprovalCard (its preset picked from the request). Shown wherever a request
 * turns up outside the center: a reply's `approval_request` part, a run's page, a plugin's panel. The part is a snapshot; the card follows the record
 * itself (approvalQuery, seeded with the snapshot, kept fresh by realtime and by its own decisions), so deciding here
 * updates the center and the other way round. Cards read the app's registry (APP_APPROVAL_REGISTRY, ./registry.ts).
 */
import { useQuery } from '@tanstack/react-query';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { ApprovalRequest } from '../../api/contract/index.ts';
import { ActionApprovalCard, ApprovalProvider, PlanApprovalCard } from '@cuckcode/ui';
import { useServices } from '../services.ts';
import { approvalQuery } from './queries.ts';
import { APP_APPROVAL_REGISTRY } from './registry.ts';
import { useDecideApproval } from './use-decide.ts';

export interface ApprovalRequestViewProps {
  readonly request: ApprovalRequest;
  /** Denser (a reply in a narrow column, a phone). */
  readonly compact?: boolean;
  /** Read-only: shows the request and its outcome without deciding (a shared or exported conversation). */
  readonly readOnly?: boolean;
}

export function ApprovalRequestView({
  request: snapshot,
  compact = false,
  readOnly = false,
}: ApprovalRequestViewProps) {
  const { api } = useServices();
  const { decide, dialog } = useDecideApproval();
  // The snapshot seeds the cache, so nothing is fetched until the record changes (realtime, a decision).
  const { data } = useQuery({ ...approvalQuery(api, snapshot.id), initialData: snapshot, staleTime: Infinity });
  const request = data;
  const onDecision = readOnly ? undefined : decide;
  return (
    <ApprovalProvider registry={APP_APPROVAL_REGISTRY}>
      {request.preview.kind === 'plan' && CAPABILITIES.chat.researchRuns ? (
        <PlanApprovalCard request={request} {...(onDecision === undefined ? {} : { onDecision })} />
      ) : (
        <ActionApprovalCard request={request} compact={compact} {...(onDecision === undefined ? {} : { onDecision })} />
      )}
      {dialog}
    </ApprovalProvider>
  );
}
