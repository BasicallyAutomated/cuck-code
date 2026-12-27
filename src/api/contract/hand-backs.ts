/**
 * Hand-backs (A2.42, 2026-11-15): anything the agent asks a person to run or approve arrives as a card with
 * Run and Copy, never as text to retype. A refused command names the rule that refused it (`refusal`) and offers
 * the approval it needs: Run is that approval, one tap, scoped to EXACTLY the command on the card (bound by
 * `argsHash`), audited and single use. A changed command is a different hash and needs a fresh hand-back. Copy puts
 * the same command on the person's clipboard (the terminal writes it with OSC 52, so it works over SSH and tmux).
 *
 * The part is self-describing (./agent-parts.ts): everything the card shows is in it, and its status is a closed
 * union. Served by server/features/approvals (./approvals.ts › `getHandBack`, `runHandBack`).
 */
import type { Id, IsoTimestamp } from './common.ts';

/** What refused the action: the rule's stable id and its own words (packages/agent-runtime/src/gate.ts › Refusal). */
export interface HandBackRefusal {
  /** `mode.plan`, `mode.ask`, `rules.deny.<n>`, `plan.policy`, `invariants`, `hook.declined`… */
  readonly ruleId: string;
  readonly rule: string;
}

/**
 * `offered`: Run is waiting for a tap; `running`; `succeeded` / `failed`: it ran, once (its result below), and can
 * never run again (running it again, or a changed command, needs a fresh approval); `expired`: no longer offered.
 */
export type HandBackStatus = 'offered' | 'running' | 'succeeded' | 'failed' | 'expired';

export interface HandBackResult {
  readonly exitCode: number | null;
  /** The last lines of what it printed (the host's own cap). */
  readonly output: string;
  readonly durationMs: number;
}

export interface HandBackPart {
  readonly type: 'hand_back';
  readonly id: Id;
  /** `run`: a command to run; `approve`: an action to approve (its command line is what Copy copies). */
  readonly kind: 'run' | 'approve';
  /** Exactly what Run runs and Copy copies. */
  readonly command: string;
  /** Where it runs, relative to the project (null: the project's root). */
  readonly cwd: string | null;
  readonly sessionId: Id;
  /** Null when nothing refused it (the agent handed it back of its own accord). */
  readonly refusal: HandBackRefusal | null;
  /** What the one-time approval is bound to: sha-256 of the canonical command and cwd. Run must send it back. */
  readonly argsHash: string;
  readonly status: HandBackStatus;
  readonly result: HandBackResult | null;
  readonly createdAt: IsoTimestamp;
  /** When Run was tapped (null until then). */
  readonly ranAt: IsoTimestamp | null;
}

/** Run: the command the card showed and its hash. Anything else than what was offered is refused (`conflict`). */
export interface RunHandBackRequest {
  readonly command: string;
  readonly argsHash: string;
}
