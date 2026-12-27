/**
 * Every AI call made for one reply (2026-11-25): the info line under each
 * assistant reply and its details panel read it. Answered by `getCodeMessageCalls` (a coding session's or projectless
 * chat's reply) and `getMessageCalls` (an assistant chat's reply on the Chat tab), from the AI cost ledger.
 *
 * A call is tied to its reply EXACTLY when its ledger row names the reply (rows written since the reply id was added
 * to the ledger context), else by the turn's time window in the same session, and then marked `approximate`: an
 * older row cannot say which reply it was for. Another session's calls are never listed.
 *
 * Calls hold ids, counts and short machine reasons, as the ledger does: no prompt, no answer, no key.
 */
import type { IsoTimestamp } from './common.ts';
import type { LedgerHopTrigger } from './ledger.ts';

/** What a call did for the reply, in plain words on the page. */
export type MessageCallRole =
  /** The Fast router that picked the routing-ladder entry (main-turn Auto). */
  | 'router'
  /** A step of the model writing the reply (or a subagent's work). */
  | 'coder'
  /** The Auto mode reviewer judging an action, or a review of the work. */
  | 'reviewer'
  /** The check planner rating the task (which checks it gets). */
  | 'decision'
  | 'supervisor'
  /** A compaction summary of the conversation. */
  | 'summary'
  | 'memory'
  /** A knowledge embed or rerank. */
  | 'knowledge'
  /** Another check (a verifier, a mutation run, a plan critic, research). */
  | 'check'
  /** An outside engine's turn (Claude Code), as the engine reported it. */
  | 'engine'
  | 'other';

/**
 * How the call ended: answered, answered after falling back (`hops` says from what), failed, refused (a vendor's or
 * the AI policy's refusal, a refused named account), or parked (no account could pay).
 */
export type MessageCallOutcome = 'ok' | 'fellBack' | 'failed' | 'refused' | 'parked';

/** One model the call tried, in order. The last is the one that answered when the call answered. */
export interface MessageCallHop {
  readonly modelId: string;
  readonly modelName: string;
  /** Why it was left (`rate-limit`, `account-unavailable` …); null on the one that answered. */
  readonly trigger: LedgerHopTrigger | null;
  readonly detail: string | null;
  readonly at: IsoTimestamp;
}

export interface MessageCall {
  /** The ledger row's id. */
  readonly id: string;
  readonly at: IsoTimestamp;
  readonly role: MessageCallRole;
  /** The subagent the call was made for (its calls are grouped under it), else null. */
  readonly subagentId: string | null;
  /** The engine that made the call when it was an outside engine's turn (`claude-code`), else null. */
  readonly engine: string | null;
  /** The model that answered, or the one tried first when none did; null when no model was tried. */
  readonly modelId: string | null;
  readonly modelName: string | null;
  /** The account that paid (its label), or null. */
  readonly accountLabel: string | null;
  readonly outcome: MessageCallOutcome;
  /** Why it did not answer as asked (an error code, a parking reason, the fallback's trigger); null on a plain answer. */
  readonly reason: string | null;
  readonly hops: readonly MessageCallHop[];
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  /** Null when the model has no price (`costGap` names why): never a zero. */
  readonly costUsd: number | null;
  readonly costGap: string | null;
  /** Null when no vendor was called, or the row was written before latency was kept. */
  readonly latencyMs: number | null;
  /** `exact`: the row names this reply; `approximate`: found by the turn's time window (an older row). */
  readonly attribution: 'exact' | 'approximate';
}

export interface MessageCalls {
  readonly messageId: string;
  /** Oldest first. */
  readonly calls: readonly MessageCall[];
  /** The model that wrote the reply (its last answered coder or engine call), or null when none answered. */
  readonly generatedModelId: string | null;
  readonly generatedModelName: string | null;
  /** The model the person picked for this message (`auto`: the router's pick), or null: no pick, or not recorded. */
  readonly askedModelId: string | null;
  readonly askedModelName: string | null;
  /**
   * Set when the reply was written by another model than the one the person picked: why, from the calls' hops
   * (`rate-limit`, `no-account` …), or null when nothing recorded a reason.
   */
  readonly mismatch: { readonly reason: string | null } | null;
  /** Some call was found by time, not by its reply id (see `MessageCall.attribution`). */
  readonly approximate: boolean;
  /** The reply is still running: more calls may come. */
  readonly running: boolean;
  /** The priced calls' sum; null when no call is priced. `unpricedCalls` says how many are not. */
  readonly costUsd: number | null;
  readonly unpricedCalls: number;
}
