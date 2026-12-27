/**
 * Rollover (A1c.9): when an account signals it is spent, mark it limited until its reset and move to the next account
 * of the pool at the next STEP BOUNDARY, never in the middle of a tool call. What counts as spent: a 429 with
 * `retry-after` or the vendor's rate-limit headers, a billing refusal ("credit balance too low"), the account's own
 * budget reached (measured from the ledger), Claude Code's usage-limit message with its reset time.
 * Accounts come back by themselves (`effectiveStatus`). Pure: no clock, no I/O.
 */
import { chooseAccount as defaultChoose, type PoolChoice } from './pools.ts';
import type { AccountRef, Pool, RolloverDecision, RolloverReason } from './types.ts';

export interface SpentSignal {
  readonly reason: RolloverReason;
  /** When the account may be used again; null when the vendor gave no time. */
  readonly until: string | null;
}

export interface FailureEvidence {
  readonly status?: number;
  /** Lower-cased header names. */
  readonly headers?: Readonly<Record<string, string>>;
  /** The vendor's error text. Read for phrases only; never stored. */
  readonly message?: string;
}

/** How long an account stays limited when the vendor gives no reset time. */
export const DEFAULT_LIMIT_SECONDS = 60;
/**
 * A billing refusal ("out of credit") holds an account for two minutes, not an hour (2026-12-03: after a top-up
 * every model of the vendor read for up to an hour). A refused call costs nothing, so the
 * next call after the hold IS the re-check; a Retry or a new message tries a held account once at once (the person's
 * word, server/features/accounts/billing.ts), and a fresh refusal holds it again.
 */
export const DEFAULT_BILLING_LIMIT_SECONDS = 120;
/** A key the vendor refused stays out for an hour (the owner replaces it; it is retried after that). */
export const KEY_REJECTED_LIMIT_SECONDS = 3600;

const BILLING =
  /credit balance (is )?too low|insufficient[_ ](credit|funds|quota)|billing|payment required|exceeded your current quota/i;
/** A 403's body that says the CREDENTIAL is bad (not a forbidden model or content, which stays a plain refusal). */
const KEY_REJECTED =
  /invalid[ _-]?(x-)?api[ _-]?key|invalid (authentication|credentials?|token)|incorrect api key|api key (is )?(not valid|invalid|revoked|expired|disabled)|authentication[_ ]error|unauthorized|key (has been )?(revoked|disabled|expired)/i;
const USAGE_LIMIT = /usage limit reached|5-hour limit|you(?:'|’)ve hit your (?:usage )?limit/i;

function resetFromHeaders(headers: Readonly<Record<string, string>>, now: string): string | null {
  const retry = headers['retry-after'];
  if (retry !== undefined) {
    const seconds = Number(retry);
    if (Number.isFinite(seconds)) return new Date(Date.parse(now) + seconds * 1000).toISOString();
    const date = Date.parse(retry);
    if (!Number.isNaN(date)) return new Date(date).toISOString();
  }
  for (const [name, value] of Object.entries(headers)) {
    if (/ratelimit.*reset$/.test(name)) {
      const date = Date.parse(value);
      if (!Number.isNaN(date)) return new Date(date).toISOString();
      const seconds = Number(value);
      if (Number.isFinite(seconds)) return new Date(Date.parse(now) + seconds * 1000).toISOString();
    }
  }
  return null;
}

/** Reads a failed call and says whether the account is spent. Null: not a spent-account signal (retry or fail elsewhere). */
export function classifySpent(evidence: FailureEvidence, now: string): SpentSignal | null {
  const message = evidence.message ?? '';
  const headerReset = resetFromHeaders(evidence.headers ?? {}, now);
  if (USAGE_LIMIT.test(message)) return { reason: 'usage-limit', until: headerReset };
  if (evidence.status === 402 || BILLING.test(message)) {
    return {
      reason: 'billing',
      until: headerReset ?? new Date(Date.parse(now) + DEFAULT_BILLING_LIMIT_SECONDS * 1000).toISOString(),
    };
  }
  if (evidence.status === 429) {
    return {
      reason: 'rate-limit',
      until: headerReset ?? new Date(Date.parse(now) + DEFAULT_LIMIT_SECONDS * 1000).toISOString(),
    };
  }
  if (evidence.status === 401 || (evidence.status === 403 && KEY_REJECTED.test(message))) {
    return {
      reason: 'key-rejected',
      until: new Date(Date.parse(now) + KEY_REJECTED_LIMIT_SECONDS * 1000).toISOString(),
    };
  }
  return null;
}

/** An account's own budget: reached when spend in its window is at or over it. */
export function budgetSpent(
  budget: { readonly limit: number; readonly windowEndsAt: string } | null,
  spentInWindow: number,
): SpentSignal | null {
  if (budget === null || spentInWindow < budget.limit) return null;
  return { reason: 'budget', until: budget.windowEndsAt };
}

export type BoundaryDecision =
  | RolloverDecision
  /** Mid tool call: record nothing to move yet; decide again at the next step boundary. */
  | { readonly kind: 'defer' };

export interface RolloverInput {
  readonly spentAccountId: string;
  readonly signal: SpentSignal;
  readonly pools: readonly Pool[];
  readonly accounts: ReadonlyMap<string, AccountRef>;
  readonly modelId: string;
  readonly now: string;
  /** Accounts already tried in this step. */
  readonly tried?: readonly string[];
  /** `tool-call`: a tool is running; the move waits for the step boundary. */
  readonly at: 'step-boundary' | 'tool-call';
  /** The pool chooser (default: this package's). A host or a verifier may wrap it; it must keep the same contract. */
  readonly choose?: typeof defaultChoose;
}

export function decideRollover(input: RolloverInput): BoundaryDecision {
  if (input.at === 'tool-call') return { kind: 'defer' };
  const until = input.signal.until ?? new Date(Date.parse(input.now) + DEFAULT_LIMIT_SECONDS * 1000).toISOString();
  // The spent account is treated as limited for this choice whatever its stored status says (a stale store must not
  // hand the work back to the account that just refused it).
  const exclude = [...(input.tried ?? []), input.spentAccountId];
  const choice: PoolChoice = (input.choose ?? defaultChoose)(input.pools, input.accounts, {
    modelId: input.modelId,
    now: input.now,
    exclude,
  });
  if (choice.kind === 'chosen') {
    return {
      kind: 'next-account',
      accountId: choice.account.id,
      poolPosition: choice.reason.poolPosition,
      borrowed: choice.reason.borrowed,
      limited: { accountId: input.spentAccountId, until, reason: input.signal.reason },
    };
  }
  const poolUntil = choice.kind === 'park' ? choice.until : null;
  const earliest = [until, poolUntil].filter((v): v is string => v !== null).sort()[0] ?? null;
  return { kind: 'park', until: earliest, reason: input.signal.reason };
}
