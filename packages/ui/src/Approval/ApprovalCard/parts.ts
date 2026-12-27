/** ApprovalCard: the card's parts as one namespace (`ApprovalCard.Frame`, `ApprovalCard.Header`, …). */
import {
  ApprovalCardActions,
  ApprovalCardComment,
  ApprovalCardFields,
  ApprovalCardFrame,
  ApprovalCardHeader,
  ApprovalCardPreview,
  ApprovalCardResult,
  ApprovalCardStatus,
  ApprovalCardTimer,
} from './ApprovalCard.tsx';

export const ApprovalCard = {
  Frame: ApprovalCardFrame,
  Header: ApprovalCardHeader,
  Preview: ApprovalCardPreview,
  Fields: ApprovalCardFields,
  Comment: ApprovalCardComment,
  Actions: ApprovalCardActions,
  Status: ApprovalCardStatus,
  Result: ApprovalCardResult,
  Timer: ApprovalCardTimer,
} as const;
