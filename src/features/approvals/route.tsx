/** /approvals and /approvals/:approvalId route module (react-router object-form lazy: the router loads `Component`). */
import { useParams } from 'react-router';
import { ApprovalsPage } from './ApprovalsPage.tsx';
import { APPROVAL_PARAM } from './params.ts';

export function Component() {
  return <ApprovalsPage openId={useParams()[APPROVAL_PARAM] ?? null} />;
}
