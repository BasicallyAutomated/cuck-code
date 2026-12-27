/**
 * Which agent runs a subagent (2026-11-29): `start_subagent`'s `harness`, independent of
 * its `model`.
 *
 *   cuck-code    this app's own agent, never the project's Claude account (also in a Claude Code session's crew,
 *                whose members otherwise run as Claude Code): on `model`; with none, on the project's DEFAULT WORKER
 *                MODEL (its settings, `WorkerTools.defaultModel`); with none set, on what this app picks by itself
 *                (its routing ladder), as a subagent of this app's agent always did.
 *   claude-code  a Claude Code session on the project's Claude account: on `model` when it is one Claude Code takes
 *                (its aliases or a `claude-…` id), else Claude Code's own default. Refused without a Claude account.
 *   omitted      exactly as before: in a Claude Code session's crew (`ClaudeSubagents.byDefault`) Claude Code, unless
 *                the parent names a model; in this app's agent's crew this app's agent, on the project's default
 *                worker model when the parent names no model, entry, tier, escalation or other project (with no
 *                default set, nothing changes).
 *
 * The parent's own `model`, `entry`, `tier`, `escalate` or `project` always wins over the project's default, and only
 * the session directing the crew gets it (a nested subagent's worker is routed, as before).
 */
import type { JsonSchema } from '../ports.ts';
import type { WorkerModel } from '../types.ts';
import type { ClaudeSubagents, StartInput, WorkerTools } from './tools.ts';
import type { WorkerCandidate, WorkerModelMatch } from './worker.ts';

/** What Claude Code takes as `--model`, in the words a refusal and a description use. */
export const CLAUDE_CODE_MODEL_WORDS = 'fable, opus, sonnet, haiku, opusplan or a claude-… model id';

/** A refusal's "did you mean": the nearest models the person can reach. */
export function nearList(near: readonly WorkerCandidate[]): string {
  return near.length === 0
    ? 'no model is reachable here'
    : `reachable near matches: ${near.map((model) => `${model.displayName} (${model.modelId}, ${model.tier})`).join('; ')}`;
}

/** Why the words named no reachable model, said plainly (`"x" is closed here: …`, `no model is called "x"`, …). */
export function matchRefusal(asked: string, match: Extract<WorkerModelMatch, { ok: false }>): string {
  const what =
    match.reason === 'blocked'
      ? `"${asked}" is closed here: ${match.blocked}`
      : match.reason === 'unknown'
        ? `no model is called "${asked}"`
        : `none of your accounts or pools reaches "${asked}"`;
  return `${what}; ${nearList(match.near)}`;
}

/** Whether this start runs on the project's default worker model when it has one (see the header). */
export function usesProjectDefault(input: StartInput, claude: ClaudeSubagents | null): boolean {
  const onThisAgent = input.harness === 'cuck-code' || (input.harness === undefined && claude?.byDefault !== true);
  return (
    onThisAgent &&
    input.claudeCode === undefined &&
    input.model === undefined &&
    input.entry === undefined &&
    input.tier === undefined &&
    input.escalate === undefined &&
    input.project === undefined
  );
}

export type DefaultWorker =
  | { readonly ok: true; readonly worker: WorkerModel | null; readonly exact: boolean }
  | { readonly ok: false; readonly message: string };

/**
 * The project's default worker model, resolved like a named one (the catalogue, the person's accounts and pools,
 * governance), marked as the project's: `worker` null when the project has none. One that cannot run here is refused
 * in words, never swapped silently for another model.
 */
export async function defaultWorkerOf(
  workers: WorkerTools,
  sessionId: string,
  signal: AbortSignal,
): Promise<DefaultWorker> {
  const modelId = (await workers.defaultModel?.(signal)) ?? null;
  if (modelId === null) return { ok: true, worker: null, exact: true };
  const match = await workers.resolve(modelId, { sessionId, signal });
  if (!match.ok)
    return {
      ok: false,
      message:
        `the project’s default worker model cannot run here: ${matchRefusal(modelId, match)}. Name a model ` +
        '(list_models), or ask the person to change the default in the project’s settings',
    };
  return { ok: true, worker: { ...match.model, projectDefault: true }, exact: match.exact };
}

/** `start_subagent`'s `harness`, offered where the project has a Claude account (both agents can run it). */
export function harnessProperty(claude: ClaudeSubagents): JsonSchema {
  return {
    type: 'string',
    enum: ['cuck-code', 'claude-code'],
    description:
      'Which agent runs it, whatever its model. "cuck-code": this app’s own agent, not the Claude account’s plan: ' +
      'on model, or without one on the project’s default worker model (list_models marks it), else on what this ' +
      `app picks. "claude-code": a Claude Code session on the project’s Claude account "${claude.account}" (the ` +
      `person’s subscription), on model when you give one (${CLAUDE_CODE_MODEL_WORDS}), else Claude Code’s ` +
      'default; not with escalate, entry, tier, lane or project. ' +
      (claude.byDefault === true
        ? 'Omitted: claude-code, unless you name a model (then cuck-code).'
        : 'Omitted: cuck-code.'),
  };
}

/** `list_models`' line marker for the project's default worker model. */
export const DEFAULT_MARK = ' [the project’s default worker model: harness cuck-code with no model runs on it]';

/** `list_models`' note on the project's default worker model. */
export function defaultNote(defaultModelId: string | null, reachable: boolean): string {
  if (defaultModelId === null)
    return 'This project has no default worker model: a worker on this app’s own agent with no model runs on what the app picks.';
  return reachable
    ? `The project’s default worker model is ${defaultModelId}.`
    : `The project’s default worker model is ${defaultModelId}, which is not reachable here now: name a model instead.`;
}
