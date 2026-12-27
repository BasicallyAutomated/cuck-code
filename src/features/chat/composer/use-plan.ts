/**
 * What the user's plan means for the composer (capability `billing`; src/app/billing): the usage notice above
 * the field — a soft warning from 80 % of the messages or tokens meter, a hard stop with Upgrade when one is spent
 * (`blocked` turns Send off; the server refuses with `limit_reached` too) — and the files-in-chat plan gate (Attach
 * opens the plans instead). Assistant conversations only: messages between people are not metered.
 */
import type { ReactNode } from 'react';
import type { MeterId } from '../../../api/contract/index.ts';
import { useEntitlement, useUsageLimitNotice } from '../../../app/billing/use-billing.tsx';

const ASSISTANT_METERS: readonly MeterId[] = ['messages', 'tokens'];
const NONE: readonly MeterId[] = [];

export interface ComposerPlan {
  readonly blocked: boolean;
  readonly notice: ReactNode;
  /** Set when the plan has no files in chat. */
  readonly onAttachLocked?: () => void;
}

export function useComposerPlan(assistant: boolean): ComposerPlan {
  const limit = useUsageLimitNotice(assistant ? ASSISTANT_METERS : NONE);
  const attachments = useEntitlement('attachments');
  return {
    blocked: limit.blocked,
    notice: limit.notice,
    ...(attachments.allowed ? {} : { onAttachLocked: attachments.upgrade }),
  };
}
