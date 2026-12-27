/** The preview kinds the library ships, keyed by `preview.kind`, and `defineApprovalPreviewKind` for your own. */
import type { ApprovalPreviewKind } from '../../types.ts';
import {
  isCalendarData,
  isCommandData,
  isDiffData,
  isEmailData,
  isFileData,
  isHttpData,
  isObjectData,
  isPaymentData,
  isPlanData,
  isSelfDeployData,
} from './data.ts';
import {
  CalendarPreview,
  CommandPreview,
  DiffPreview,
  EmailPreview,
  FilePreview,
  FormPreview,
  HttpPreview,
  KeyValuePreview,
  PaymentPreview,
  PlanPreview,
} from './previews.tsx';
import { SelfDeployPreview } from './self-deploy.tsx';

/** Narrows a typed preview kind to the registry's `unknown` data (its guard runs before its component). */
export function defineApprovalPreviewKind<D>(kind: ApprovalPreviewKind<D>): ApprovalPreviewKind {
  return kind as unknown as ApprovalPreviewKind;
}

/** The fallback draws anything. */
const anything = (_data: unknown): _data is unknown => true;

/** The kinds the library ships (KNOWN_APPROVAL_PREVIEW_KINDS). */
export const DEFAULT_APPROVAL_PREVIEWS: Readonly<Record<string, ApprovalPreviewKind>> = {
  diff: defineApprovalPreviewKind({ component: DiffPreview, accepts: isDiffData, icon: 'diff' }),
  command: defineApprovalPreviewKind({ component: CommandPreview, accepts: isCommandData, icon: 'terminal' }),
  email: defineApprovalPreviewKind({ component: EmailPreview, accepts: isEmailData, icon: 'mail' }),
  calendar_event: defineApprovalPreviewKind({ component: CalendarPreview, accepts: isCalendarData, icon: 'event' }),
  http_request: defineApprovalPreviewKind({ component: HttpPreview, accepts: isHttpData, icon: 'webhook' }),
  payment: defineApprovalPreviewKind({ component: PaymentPreview, accepts: isPaymentData, icon: 'receipt' }),
  file_operation: defineApprovalPreviewKind({ component: FilePreview, accepts: isFileData, icon: 'folder' }),
  form: defineApprovalPreviewKind({ component: FormPreview, accepts: isObjectData, icon: 'blockForm' }),
  plan: defineApprovalPreviewKind({ component: PlanPreview, accepts: isPlanData, icon: 'plan' }),
  self_deploy: defineApprovalPreviewKind({ component: SelfDeployPreview, accepts: isSelfDeployData, icon: 'server' }),
  key_value: { component: KeyValuePreview, accepts: anything, icon: 'fileData' },
};
