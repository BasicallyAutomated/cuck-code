/**
 * Hooks (A5.2, Claude Code parity; DESIGN.md § Loops › Custom harnesses: "its default mode, hooks and verifier
 * steps"): a project's own commands run at five points of a session, and what they answer can change what happens.
 * Contract only: the hook runner is lane cc45's.
 *
 *  - `PreToolUse` before a tool call: `allow` (skip the gate's ask, never past the mode ceiling), `deny` (refuse it
 *    with the reason), `ask` (put it in front of the person), or `continue` (no opinion); it may rewrite the input;
 *  - `PostToolUse` after a call: may add context for the model, or `block` (the model is told the reason);
 *  - `Stop` when the agent wants to end the turn: `block` keeps it going with the reason as the next input;
 *  - `SessionStart`: may add context to the session's first turn;
 *  - `UserPromptSubmit` before a person's prompt reaches the model: may add context, or `block` the prompt.
 *
 * A hook's output is untrusted text: the runtime wraps `context` before it reaches a model. A hook that times out or
 * crashes is `continue` with its error recorded, except a `PreToolUse` hook marked `required`, which fails closed.
 */
import type { StepToolCall } from '../types.ts';

export const HOOK_EVENTS = ['PreToolUse', 'PostToolUse', 'Stop', 'SessionStart', 'UserPromptSubmit'] as const;
export type HookEvent = (typeof HOOK_EVENTS)[number];

interface HookBase {
  readonly sessionId: string;
  readonly projectId: string;
}

export type HookInput =
  | (HookBase & { readonly event: 'PreToolUse'; readonly call: StepToolCall })
  | (HookBase & {
      readonly event: 'PostToolUse';
      readonly call: StepToolCall;
      readonly ok: boolean;
      /** The tool's output, cut to the hook's limit (untrusted). */
      readonly output: string;
    })
  | (HookBase & { readonly event: 'Stop'; readonly turnId: string; readonly lastText: string })
  | (HookBase & { readonly event: 'SessionStart'; readonly source: 'new' | 'resume' | 'fork' })
  | (HookBase & { readonly event: 'UserPromptSubmit'; readonly prompt: string });

/** What a hook answers; which decisions an event accepts is `HOOK_DECISIONS`. */
export interface HookVerdict {
  readonly decision: 'continue' | 'allow' | 'deny' | 'ask' | 'block';
  /** Shown to the person and, for `deny` / `block`, told to the model. */
  readonly reason: string | null;
  /** Extra context for the model (untrusted text). */
  readonly context: string | null;
  /** `PreToolUse` only: the call's input as the hook rewrote it (the gate checks the new input). */
  readonly updatedInput?: unknown;
}

export const HOOK_DECISIONS = {
  PreToolUse: ['continue', 'allow', 'deny', 'ask'],
  PostToolUse: ['continue', 'block'],
  Stop: ['continue', 'block'],
  SessionStart: ['continue'],
  UserPromptSubmit: ['continue', 'block'],
} as const satisfies Readonly<Record<HookEvent, readonly HookVerdict['decision'][]>>;

export interface HookSpec {
  readonly id: string;
  readonly event: HookEvent;
  /** A tool-name pattern for the tool events (`fs.*`, `cmd.run`); null = every tool. */
  readonly matcher: string | null;
  /** The command run where the session's commands run; it reads the input as JSON on stdin. */
  readonly command: string;
  readonly timeoutMs: number;
  /** A `PreToolUse` hook that fails (times out, crashes) refuses the call instead of continuing. */
  readonly required: boolean;
}

/** Runs the project's hooks for one event; the verdicts of several hooks are merged (`mergeVerdicts`). */
export interface HookPort {
  hooksFor(projectId: string, event: HookEvent): Promise<readonly HookSpec[]>;
  run(hook: HookSpec, input: HookInput, signal: AbortSignal): Promise<HookVerdict>;
}

/** Whether `decision` is one `event` accepts (anything else is read as `continue` and recorded). */
export function acceptsDecision(event: HookEvent, decision: HookVerdict['decision']): boolean {
  return (HOOK_DECISIONS[event] as readonly string[]).includes(decision);
}

const STRENGTH: Readonly<Record<HookVerdict['decision'], number>> = {
  continue: 0,
  allow: 1,
  ask: 2,
  block: 3,
  deny: 3,
};

/** Several hooks' verdicts as one: the strongest decision wins (deny/block > ask > allow > continue); contexts join. */
export function mergeVerdicts(event: HookEvent, verdicts: readonly HookVerdict[]): HookVerdict {
  const valid = verdicts.map((verdict) =>
    acceptsDecision(event, verdict.decision) ? verdict : { ...verdict, decision: 'continue' as const },
  );
  const strongest = valid.reduce<HookVerdict | null>(
    (best, verdict) => (best === null || STRENGTH[verdict.decision] > STRENGTH[best.decision] ? verdict : best),
    null,
  );
  const contexts = valid.map((verdict) => verdict.context).filter((context): context is string => context !== null);
  return {
    decision: strongest?.decision ?? 'continue',
    reason: strongest?.reason ?? null,
    context: contexts.length === 0 ? null : contexts.join('\n\n'),
    ...(strongest?.updatedInput === undefined ? {} : { updatedInput: strongest.updatedInput }),
  };
}
