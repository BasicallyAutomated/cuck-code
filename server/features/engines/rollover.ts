/**
 * Subscription rollover (A4e.6): when a Claude subscription hits its usage limit, moving the work to another of the
 * same person's subscriptions. A STUB, on purpose (owner decision D12, 2026-11-12: not a priority; docs/w0/A0.7:
 * Anthropic's terms may read it as getting around a limit). The interface is here so a later decision can fill it in
 * without touching the engines; today every answer is `not_available`, and a spent subscription parks its work
 * until its reset (it never moves to another account).
 */
import type { ClaudeRolloverStatus } from '../../../src/api/contract/index.ts';
import { rolloverStatus } from '../accounts/claude.ts';

export interface RolloverDecision {
  /** Always `park`: the work waits for this account's reset; it is never moved. */
  readonly action: 'park';
  readonly accountId: string;
  readonly until: string | null;
  readonly status: ClaudeRolloverStatus;
}

export interface SubscriptionRolloverPort {
  status(): ClaudeRolloverStatus;
  /** What happens when `accountId` reports its usage limit (resetting at `until`, when Claude Code said). */
  onLimit(accountId: string, until: string | null): RolloverDecision;
}

/** The only implementation: not available. */
export const NO_ROLLOVER: SubscriptionRolloverPort = {
  status: rolloverStatus,
  onLimit: (accountId, until) => ({ action: 'park', accountId, until, status: rolloverStatus() }),
};
