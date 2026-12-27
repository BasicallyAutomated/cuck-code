/**
 * The runtime's gate: modes, ceilings and the decision before an action runs (§ Permission modes, § Modes).
 *
 *  - A read runs in every mode. `plan` refuses everything else but a command the planning policy proved read-only
 *    (./planning/policy.ts › planSafeCommand); `bypass` runs everything.
 *  - `ask` asks the person for every change; `acceptEdits` runs edits and asks for the rest.
 *  - `auto` asks the REVIEWER first, which answers allow or escalate, and FAILS CLOSED: no reviewer, a timeout, a
 *    throw or an unreadable verdict all become the person's prompt, never an allow.
 *
 * This is the contract's gate, deliberately small: the reviewer's own behaviour (the rolling re-check, its prompt) is
 * A2.5's, and the host's hard limits (deny list, protected paths, confinement) still apply under every mode.
 */
import type { PermissionDecision } from '@cuckcode/tool-host/protocol';
import type { Clock, ReviewerPort, ReviewRequest, ReviewVerdict } from './ports.ts';
import type { ApprovalMemory } from './gate/approval-memory.ts';
import { shapeKey } from './gate/approval-memory.ts';
import { isSafeCommand } from './gate/safe-commands.ts';
import { MODE_CEILING_KEYS, MODES, type GateDecision, type Mode, type ModeCeiling, type ToolEffect } from './types.ts';

// ── refusals: every refusal names the rule that made it (A2.42) ────────────────────────────────────────────────

/**
 * What refused an action, in the words a person can act on: the rule's stable id, the rule's own text, and what
 * would let THIS action run. A refused command is handed back to the person (a card with Run and Copy): Run is a
 * one-time approval of exactly that command, so `needs: 'approval'` is what the card offers. A person's own "no" is
 * never offered back (`needs: 'none'`).
 */
export interface Refusal {
  /** `mode.plan`, `mode.ask`…, `rules.deny.<n>`, `plan.policy`, `invariants`, `person.declined`, `hook.declined`. */
  readonly ruleId: string;
  /** The rule's own words: a mode's line from MODE_RULES, a deny rule exactly as written, the policy's reason. */
  readonly rule: string;
  readonly needs: 'approval' | 'none';
}

/** The line each mode refuses under (the mode table above, in a person's words). */
export const MODE_RULES: Readonly<Record<Mode, string>> = {
  plan: 'Plan reads and plans; it changes nothing except the plan.',
  ask: 'Manual asks before every edit, command and git change.',
  acceptEdits: 'Auto-edit runs edits; commands and git changes ask first.',
  auto: 'Auto runs what the reviewer allows; anything else asks first.',
  bypass: 'Bypass runs everything.',
};

export const modeRefusal = (mode: Mode): Refusal => ({
  ruleId: `mode.${mode}`,
  rule: MODE_RULES[mode],
  needs: 'approval',
});

/** A deny rule the person or the project wrote: named by its place in the list, quoted exactly. */
export const denyRuleRefusal = (rule: { readonly id: string; readonly spec: string }): Refusal => ({
  ruleId: rule.id,
  rule: `deny ${rule.spec}`,
  needs: 'approval',
});

export const policyRefusal = (ruleId: 'plan.policy' | 'invariants', reason: string): Refusal => ({
  ruleId,
  rule: reason,
  needs: 'approval',
});

export const DECLINED: Refusal = { ruleId: 'person.declined', rule: 'The person said no.', needs: 'none' };

/** The refusal as one line for the model and the transcript: what refused it, then the rule's words. */
export const refusalLine = (refusal: Refusal): string => `refused by ${refusal.ruleId}: ${refusal.rule}`;

/**
 * How long the reviewer has before its silence escalates to the person. The reviewer runs on the chat's own model, a
 * thinking one included (2026-12-11: Kimi K3.1 Pro's reviews took 6 s on average and up to 20 s and more, and 20 s
 * sent every slow one to the person as a card). The server's review deadline is this same limit (hosting.ts).
 */
export const REVIEWER_TIMEOUT_MS = 90_000;

export function modeRank(mode: Mode): number {
  return MODES.indexOf(mode);
}

/** The mode a person gets: what they asked for, lowered to the ceiling. */
export function clampMode(requested: Mode, ceiling: ModeCeiling): Mode {
  return modeRank(requested) <= modeRank(ceiling.max) ? requested : ceiling.max;
}

/** A subagent's mode: what its parent asked for it, never above the parent's own. */
export function subagentMode(parent: Mode, requested: Mode): Mode {
  return modeRank(requested) <= modeRank(parent) ? requested : parent;
}

/**
 * A person's ceiling (A2.4): `code.mode.auto` opens Auto, `code.mode.bypass` opens Bypass (and everything
 * below it); without either, Auto-edit is the top. A machine rule, a lane and the organisation may only LOWER it, and
 * the ceiling names whichever set it last (the mode picker shows why).
 */
export function ceilingFor(input: {
  readonly has: (key: string) => boolean;
  readonly machine?: Mode | null;
  readonly lane?: Mode | null;
  readonly organization?: Mode | null;
}): ModeCeiling {
  const fromKeys: Mode = input.has(MODE_CEILING_KEYS.bypass)
    ? 'bypass'
    : input.has(MODE_CEILING_KEYS.auto)
      ? 'auto'
      : 'acceptEdits';
  let ceiling: ModeCeiling = { max: fromKeys, reason: 'keys' };
  const lower = (mode: Mode | null | undefined, reason: ModeCeiling['reason']): void => {
    if (mode !== null && mode !== undefined && modeRank(mode) < modeRank(ceiling.max)) ceiling = { max: mode, reason };
  };
  lower(input.organization, 'organization');
  lower(input.machine, 'machine');
  lower(input.lane, 'lane');
  return ceiling;
}

/** Whether a mode is within a ceiling (a request above it is refused, never silently lowered, at the API). */
export const withinCeiling = (mode: Mode, ceiling: ModeCeiling): boolean => modeRank(mode) <= modeRank(ceiling.max);

/**
 * Reads the reviewer still sees in `auto` (§ The reviewer: "plain reads skip it unless the path looks sensitive"):
 * credentials, keys, environment files, the person's own shell and cloud config.
 */
const SENSITIVE = [
  /(^|\/)\.env(\.|$)/i,
  /(^|\/)\.ssh(\/|$)/i,
  /(^|\/)\.aws(\/|$)/i,
  /(^|\/)\.gnupg(\/|$)/i,
  /(^|\/)\.npmrc$/i,
  /(^|\/)\.netrc$/i,
  /(^|\/)\.git-credentials$/i,
  /\.(pem|key|p12|pfx|kdbx)$/i,
  /(^|\/)id_(rsa|ed25519|ecdsa)(\.pub)?$/i,
  /secret|credential|password/i,
  // A token that is a secret (an API, access, auth or bearer token; a file named token or tokens with a secrets-file
  // extension), never the word alone: `css/tokens.css` is design tokens, not a credential (2026-11-26).
  /(api|access|auth|bearer|refresh|session|github|gh|npm)[-_]?tokens?/i,
  /(^|\/)\.?tokens?(\.(json|txt|env|ya?ml|ini|cfg|conf|toml))?$/i,
];

export const isSensitiveTarget = (target: string): boolean => SENSITIVE.some((pattern) => pattern.test(target));

/** What the mode alone says about an action, before anyone is asked. */
export type ModeVerdict = 'allow' | 'refuse' | 'ask_person' | 'ask_reviewer';

/**
 * `planSafe`: the planning policy proved this command read-only (./planning/policy.ts › planSafeCommand), so plan
 * mode runs it; every other mode ignores it (a read-only command still asks where the mode asks).
 */
export function modeVerdict(mode: Mode, effect: ToolEffect | 'read', planSafe = false): ModeVerdict {
  if (effect === 'read') return 'allow';
  switch (mode) {
    case 'plan':
      return planSafe && effect === 'execute' ? 'allow' : 'refuse';
    case 'bypass':
      return 'allow';
    case 'acceptEdits':
      return effect === 'edit' || effect === 'control' ? 'allow' : 'ask_person';
    case 'auto':
      return effect === 'control' ? 'allow' : 'ask_reviewer';
    case 'ask':
      return 'ask_person';
  }
}

export interface GateOutcome {
  readonly allowed: boolean;
  readonly decision: GateDecision;
  /** The person's answer when they were asked (`allow_session` is remembered by whoever asked). */
  readonly personDecision: PermissionDecision | null;
  /** The reviewer's reason when it escalated (shown on the person's card). */
  readonly escalation: string | null;
}

export interface GateDeps {
  readonly reviewer: ReviewerPort | null;
  readonly clock: Clock;
  /** Asks the person (the UI's permission card); resolves with their decision. */
  readonly askPerson: (escalation: string | null, signal: AbortSignal) => Promise<PermissionDecision>;
  readonly reviewerTimeoutMs?: number;
  /**
   * The reviewer's rolling check escalated (./loop/watch.ts): this non-read action goes to the person with the
   * reason, whatever the mode or the reviewer would say about the action alone (`plan` still refuses).
   */
  readonly forcedEscalation?: string | null;
  /**
   * What this session already allowed (./gate/approval-memory.ts): a shape the person allowed "for the rest of the
   * session" (here, or in a session this one is a worker of) runs without asking in any mode that would ask; one the reviewer allowed is allowed again in `auto`
   * without asking it. Absent: nothing is remembered (each action is decided alone).
   */
  readonly memory?: ApprovalMemory | null;
  /** The planning policy proved this command read-only: plan mode runs it (`modeVerdict`). Absent: it did not. */
  readonly planSafe?: boolean;
}

/** Why `auto` asks the person when the host gave no reviewer (a host that never has one may leave it off its cards). */
export const NO_REVIEWER = 'no reviewer is configured';

/** The reviewer's answer within its time, or `escalate` (a timeout, a throw, a malformed verdict). */
export async function askReviewer(
  reviewer: ReviewerPort | null,
  request: ReviewRequest,
  clock: Clock,
  signal: AbortSignal,
  timeoutMs = REVIEWER_TIMEOUT_MS,
): Promise<ReviewVerdict> {
  if (reviewer === null) return { verdict: 'escalate', reason: NO_REVIEWER };
  const local = new AbortController();
  const stop = (): void => {
    local.abort(signal.reason);
  };
  signal.addEventListener('abort', stop, { once: true });
  try {
    const timer = clock.sleep(timeoutMs, local.signal).then(
      (): ReviewVerdict => ({ verdict: 'escalate', reason: 'the reviewer did not answer in time' }),
      (): ReviewVerdict => ({ verdict: 'escalate', reason: 'the review was cancelled' }),
    );
    const answer = reviewer.review(request, local.signal).then(
      (verdict: unknown): ReviewVerdict => readVerdict(verdict),
      (error: unknown): ReviewVerdict => ({ verdict: 'escalate', reason: reviewerFailure(error) }),
    );
    return await Promise.race([answer, timer]);
  } finally {
    signal.removeEventListener('abort', stop);
    local.abort();
  }
}

/** Plain words for a reviewer that could not run: the model's own failure text (already scrubbed), short. */
export function reviewerFailure(error: unknown): string {
  const text = error instanceof Error ? error.message.replace(/\s+/g, ' ').trim() : '';
  return text === '' ? 'the reviewer failed' : `the reviewer could not run: ${text.slice(0, 240)}`;
}

/** Only a well-formed `allow` allows. */
function readVerdict(value: unknown): ReviewVerdict {
  if (typeof value !== 'object' || value === null) return { verdict: 'escalate', reason: 'unreadable verdict' };
  const record = value as { readonly verdict?: unknown; readonly reason?: unknown };
  if (record.verdict === 'allow') return { verdict: 'allow' };
  const reason = typeof record.reason === 'string' && record.reason !== '' ? record.reason : 'unreadable verdict';
  return { verdict: 'escalate', reason };
}

/** Decides one action under a mode: the mode, then the reviewer (`auto`), then the person. */
export async function decide(
  mode: Mode,
  effect: ToolEffect | 'read',
  review: ReviewRequest,
  deps: GateDeps,
  signal: AbortSignal,
): Promise<GateOutcome> {
  const sensitiveRead = mode === 'auto' && effect === 'read' && isSensitiveTarget(review.action.target);
  const verdict = sensitiveRead ? 'ask_reviewer' : modeVerdict(mode, effect, deps.planSafe === true);
  const forced = deps.forcedEscalation ?? null;
  if (forced !== null && effect !== 'read' && verdict !== 'refuse') {
    const person = await deps.askPerson(forced, signal);
    return person === 'deny'
      ? { allowed: false, decision: 'refused', personDecision: person, escalation: forced }
      : { allowed: true, decision: 'person', personDecision: person, escalation: forced };
  }
  if (verdict === 'allow') {
    return { allowed: true, decision: effect === 'read' ? 'read' : 'mode', personDecision: null, escalation: null };
  }
  if (verdict === 'refuse') return { allowed: false, decision: 'refused', personDecision: null, escalation: null };
  const memory = deps.memory ?? null;
  const sessionId = review.session.id;
  const key = shapeKey(review.action, review.machineId);
  // A worker reads its parent's session allows (./gate/approval-memory.ts), also one started before this process.
  if (review.session.parentId !== null) memory?.inherit(sessionId, review.session.parentId);
  const remembered = memory?.allowed(sessionId, key) ?? null;
  if (remembered === 'person' || (remembered === 'reviewer' && verdict === 'ask_reviewer'))
    return { allowed: true, decision: remembered, personDecision: null, escalation: null };
  let escalation: string | null = null;
  if (verdict === 'ask_reviewer') {
    // A command that is safe by construction (a wait, a read, a probe of the person's own hosts) runs without a
    // reviewer, even when the reviewer is down (./gate/safe-commands.ts).
    if (isSafeCommand(review.action, review.context))
      return { allowed: true, decision: 'mode', personDecision: null, escalation: null };
    const answer = await askReviewer(deps.reviewer, review, deps.clock, signal, deps.reviewerTimeoutMs);
    if (answer.verdict === 'allow') {
      memory?.remember(sessionId, key, 'reviewer');
      return { allowed: true, decision: 'reviewer', personDecision: null, escalation: null };
    }
    escalation = answer.reason;
  }
  const person = await deps.askPerson(escalation, signal);
  if (person === 'allow_session') memory?.remember(sessionId, key, 'person');
  return person === 'deny'
    ? { allowed: false, decision: 'refused', personDecision: person, escalation }
    : { allowed: true, decision: 'person', personDecision: person, escalation };
}
