/**
 * A reply's approval request (`approvals.inChat`), decided in place: the app's one approval card
 * (../approvals/ApprovalRequestView.tsx), kept live (a decision made in the approvals center, or on another device,
 * shows here too). Loaded lazily by ./PlacedPart.tsx.
 */
import type { ApprovalRequest } from '../../api/contract/index.ts';
import { ApprovalRequestView } from '../approvals/ApprovalRequestView.tsx';
import { useApprovalsLive } from '../approvals/use-decide.ts';

export function ReplyApproval({ request }: { readonly request: ApprovalRequest }) {
  useApprovalsLive();
  return <ApprovalRequestView request={request} compact />;
}
