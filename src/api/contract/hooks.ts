/**
 * Hooks (A5.2, Claude Code parity): a project's commands run at PreToolUse, PostToolUse, Stop, SessionStart and
 * UserPromptSubmit, and their verdicts can allow, deny, ask, block or add context. The runtime's port is `HookPort`
 * (packages/agent-runtime/src/contract/hooks.ts); the hook runner and the settings screen are lane cc45's. Contract
 * only (W3 round 2, lane cc27).
 */
import type { Id, IsoTimestamp } from './common.ts';

export type HookEvent = 'PreToolUse' | 'PostToolUse' | 'Stop' | 'SessionStart' | 'UserPromptSubmit';

export type HookDecision = 'continue' | 'allow' | 'deny' | 'ask' | 'block';

export interface HookSpec {
  readonly id: Id;
  readonly event: HookEvent;
  readonly matcher: string | null;
  readonly command: string;
  readonly timeoutMs: number;
  readonly required: boolean;
}

export interface HookVerdict {
  readonly decision: HookDecision;
  readonly reason: string | null;
  readonly context: string | null;
  readonly updatedInput?: unknown;
}

/** One hook run as a session's activity lists it. */
export interface HookRun {
  readonly hookId: Id;
  readonly event: HookEvent;
  readonly sessionId: Id;
  readonly verdict: HookVerdict;
  /** `timeout` / `crashed` runs count as `continue`, except a required PreToolUse hook (refused). */
  readonly outcome: 'ran' | 'timeout' | 'crashed';
  readonly durationMs: number;
  readonly at: IsoTimestamp;
}
