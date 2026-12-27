/**
 * The routing ladder on a crew (A2.39 over `@cuckcode/model-routing`'s ladder): before a subagent's first call the Fast
 * router reads the list and assigns it an entry (mode `on`), or the agent's own pick stands (mode `off`); every model
 * call of that subagent then asks for the entry's model and effort, inside the entry's tier (the hub's billing still
 * walks the tier's fallbacks and records every hop). After its turn, a failure moves it up ONE entry and it tries again:
 *
 *   - `verifier-failed`   the end-of-task report (A2.29's `known_unknowns`) names a failed check
 *   - `review-rejected`   a working role (coder, designer) whose task ran no tests is reviewed by the next entry up
 *   - `supervisor-stuck`  the hook the supervisor (A2b.8) calls, `routing.supervisorStuck(sessionId)`: not on integ
 *                         yet, so nothing calls it in the product; the verifier calls it as the supervisor would
 *
 * The A2.32 tier rules hold underneath (`routeSubagent` is the rule a missing router answer falls back to), Frontier
 * keeps its three ways in, and past the last entry the subagent parks for a person (its outcome says why).
 */
import { decisionRouterAnswer, type DecisionPort } from '@cuckcode/model-routing';
import {
  assignEntry,
  climbLadder,
  explainAssignment,
  parseReview,
  parseRouterAnswer,
  reviewEntryFor,
  reviewPrompt,
  routerModelFor,
  routerPrompt,
  type Catalogue,
  type ClimbDecision,
  type Ladder,
  type LadderAssignment,
  type LadderFailure,
  type LadderGate,
  type LearnedAssignInput,
  type RoutingMode,
  type TierRequest,
} from '@cuckcode/model-routing';
import type { EffortRequest, ModelChoice } from '../loop/request.ts';
import type { ModelPort, ModelRequest } from '../ports.ts';
import type { AgentSession, Part, SubagentRole, SubagentSpec, Turn } from '../types.ts';
import { diffFromSteps } from '../review/diff.ts';
import { finalText } from './member.ts';
import { ROLE_KIND, routeSubagent, type SubagentSignals } from './routing.ts';

/** The reasons a ladder's own calls carry, so a host can bill them under the right role (router: `fast`). */
export const LADDER_ROUTER_REASON = 'ladder router';
export const LADDER_REVIEW_REASON = 'ladder review';

/**
 * A subagent spec with the entry the agent asked for. Lane-local until the runtime contract (`SubagentSpec`, owned
 * by the contract lane) grows the field: `start_subagent` builds it, the crew passes the object through untouched.
 */
export type LadderSpec = SubagentSpec & { readonly entry?: string | null };

export const agentPickOf = (spec: SubagentSpec): string | null => (spec as LadderSpec).entry ?? null;

/** Words that say a task reads or makes pictures (an SVG logo, a screenshot): its model must take images. */
const IMAGE_WORDS = /\b(images?|screenshots?|svg|png|jpe?g|webp|pictures?|photos?|logos?|mock-?ups?|visual(ly)?)\b/i;

/** Whether a subagent's task needs a model that takes images (a designer, or a task about pictures). */
export const needsImages = (spec: Pick<SubagentSpec, 'role' | 'title' | 'task'>): boolean =>
  spec.role === 'designer' || IMAGE_WORDS.test(`${spec.title}\n${spec.task}`);

export interface LadderConfig {
  readonly ladder: Ladder;
  readonly mode: RoutingMode;
  readonly catalogue: Catalogue;
  readonly gate?: LadderGate;
  /** An entry a person picked for every subagent of this session, if any. */
  readonly personPick?: string | null;
  /** The model the router call runs on (a project's, else the app's; null or unusable: the first Fast entry). */
  readonly routerModelId?: string | null;
  /**
   * Whether the reply this subagent belongs to runs on the person's own pick (the host's reply scope): its subagents
   * then run on that pick too (the host moves their calls there), so a subagent its parent did not give a model of
   * its own is not routed at all (2026-11-28: the router was asked anyway, its answer thrown away, and the card named
   * the ladder's reason for a model that never ran).
   */
  readonly pinnedReply?: () => boolean;
  /**
   * A decision model for the router (opt-in, Lab › Models › Routing mode): asked first; under `threshold` (default 0.8),
   * or when it fails, the router model answers as before.
   */
  readonly decision?: { readonly port: DecisionPort; readonly threshold?: number } | null;
}

export interface JudgeInput {
  readonly sessionId: string;
  readonly spec: SubagentSpec;
  readonly session: AgentSession;
  readonly turn: Turn | null;
  /** The parts the turn emitted (its `known_unknowns`, when the runtime wrote one). */
  readonly parts: readonly Part[];
  readonly signal: AbortSignal;
}

export interface LadderRouting {
  readonly config: LadderConfig;
  /** Assigns the subagent its entry (one Fast router call in mode `on`). */
  assign(session: AgentSession, spec: SubagentSpec, signal: AbortSignal, signals?: SubagentSignals): Promise<void>;
  assignment(sessionId: string): LadderAssignment | null;
  /** The runtime's `tier` hook: the entry's tier, with the card's reason. */
  tier(session: AgentSession): TierRequest | null;
  /** The runtime's `modelChoice` hook: the entry's model and effort. */
  modelChoice(session: AgentSession): ModelChoice;
  /** The crew card's line for it. */
  explain(sessionId: string): string | null;
  /** Whether the finished turn failed in a way that moves it up. */
  judge(input: JudgeInput): Promise<LadderFailure | null>;
  /** Applies one failure: up one entry, a retry, or a park. */
  fail(sessionId: string, failure: LadderFailure): ClimbDecision | null;
  /**
   * The supervisor's hook (A2b.8): marks the subagent stuck. Its turn's judgement is then `supervisor-stuck` (whatever
   * the turn's own status), so it moves up one entry and runs again; the supervisor stops the turn itself.
   */
  supervisorStuck(sessionId: string): void;
  /**
   * Said loudly when the subagent does not run on the entry its parent named (closed here, or its model takes no
   * images for an image task): what was asked, what runs instead and why. Null when it runs on what was asked.
   */
  substitute?(sessionId: string): string | null;
}

/** Roles whose work a review checks when no tests ran (the others answer reads: a review would buy nothing). */
const WORKING_ROLES: ReadonlySet<SubagentRole> = new Set(['coder', 'designer']);

interface Report {
  readonly items: readonly { readonly kind: string; readonly text: string }[];
}

/** The end-of-task reports among a turn's parts (A2.29's `known_unknowns`). */
const reportsOf = (parts: readonly Part[]): readonly Report[] =>
  parts.flatMap((part) => (part.type === 'known_unknowns' ? [part as unknown as Report] : []));

/** A failed check, as A2.29's report words it (`<check> failed`). */
const failedCheck = (parts: readonly Part[]): boolean =>
  reportsOf(parts).some((report) =>
    report.items.some((item) => item.kind === 'skipped' && item.text.endsWith(' failed')),
  );

/** No report, or one that says no test covered the work (no verifier, or untested files). */
const untested = (parts: readonly Part[]): boolean => {
  const reports = reportsOf(parts);
  if (reports.length === 0) return true;
  return reports.some((report) =>
    report.items.some((item) => item.kind === 'untested' || item.text === 'no verifier ran on this task'),
  );
};

async function answerOf(model: ModelPort, request: EffortRequest): Promise<string> {
  let text = '';
  for await (const event of model.stream(request)) if (event.type === 'text.delta') text += event.text;
  return text;
}

const userMessage = (text: string): ModelRequest['messages'] => [{ role: 'user', content: [{ type: 'text', text }] }];

/** The pure decisions a routing makes (`@cuckcode/model-routing`'s). */
export interface LadderDecisions {
  /** Gets the task's kind too (A4b.10): a host passes `learnedAssignEntry(...)` to start it at its learned entry. */
  readonly assignEntry?: (input: LearnedAssignInput) => LadderAssignment | null;
  readonly climbLadder?: typeof climbLadder;
  readonly routerPrompt?: typeof routerPrompt;
}

export function createLadderRouting(options: {
  readonly config: LadderConfig;
  /** The model the router and reviews run on (the host's billed port; not the crew's metered one). */
  readonly model: ModelPort;
  /** The decisions, injectable for the verifier (a mutant that ignores the list, say). */
  readonly decide?: LadderDecisions;
}): LadderRouting {
  const { config, model } = options;
  const decide: Required<LadderDecisions> = { assignEntry, climbLadder, routerPrompt, ...options.decide };
  const { ladder, catalogue } = config;
  const gate = config.gate ?? {};
  const assignments = new Map<string, LadderAssignment>();
  /** Each subagent's own gate: the routing's, plus `images` for a task that needs them (climbs keep it). */
  const gates = new Map<string, LadderGate>();
  const substitutes = new Map<string, string>();
  const stuck = new Set<string>();
  const routerModel = routerModelFor(ladder, catalogue, gate, config.routerModelId ?? null);

  async function route(session: AgentSession, spec: SubagentSpec, signal: AbortSignal, gate: LadderGate) {
    if (config.mode !== 'on') return null;
    const prompt = decide.routerPrompt(
      ladder,
      catalogue,
      { title: spec.title, task: spec.task, role: spec.role, paths: [] },
      gate,
    );
    if (config.decision !== undefined && config.decision !== null) {
      const picked = await decisionRouterAnswer(
        config.decision.port,
        ladder,
        catalogue,
        { title: spec.title, task: spec.task, role: spec.role, paths: [] },
        { gate, signal, ...(config.decision.threshold === undefined ? {} : { threshold: config.decision.threshold }) },
      );
      if (picked !== null) return { entryId: picked.entryId, reason: picked.reason };
    }
    try {
      const text = await answerOf(model, {
        ledger: session.ledger,
        tier: { tier: 'fast', reason: LADDER_ROUTER_REASON },
        modelId: routerModel,
        system: prompt.system,
        messages: userMessage(prompt.user),
        tools: [],
        signal,
      });
      return parseRouterAnswer(text, ladder);
    } catch {
      return null;
    }
  }

  function apply(sessionId: string, failure: LadderFailure): ClimbDecision | null {
    const current = assignments.get(sessionId);
    if (current === undefined) return null;
    const decision = decide.climbLadder(current, ladder, catalogue, failure, gates.get(sessionId) ?? gate);
    if (decision.kind !== 'park') assignments.set(sessionId, decision.assignment);
    else assignments.set(sessionId, { ...current, failures: decision.failures, reason: `parked: ${decision.reason}` });
    return decision;
  }

  return {
    config,
    async assign(session, spec, signal, signals) {
      const agentPick = agentPickOf(spec);
      const parentChose =
        (spec.worker ?? null) !== null ||
        (spec.escalation ?? null) !== null ||
        (spec.claudeCode ?? null) !== null ||
        agentPick !== null;
      if (!parentChose && config.pinnedReply?.() === true) return;
      const rule = routeSubagent(spec, signals).routed;
      const taskGate: LadderGate = needsImages(spec) ? { ...gate, needs: ['images'] } : gate;
      gates.set(session.id, taskGate);
      const input = {
        ladder,
        catalogue,
        // An entry the parent named runs (2026-12-03: in mode `on` it was only recorded, and the router's cheapest
        // entry ran instead); the router decides only when nobody named one.
        mode: agentPick === null ? config.mode : ('off' as const),
        agentPick,
        personPick: config.personPick ?? null,
        rule: { tier: rule.tier, reason: rule.reason },
        gate: taskGate,
        taskKind: ROLE_KIND[spec.role],
      };
      // A person's pick, when its entry is open, wins before the router: it is not asked for an answer nobody reads.
      const picked = decide.assignEntry({ ...input, router: null });
      const assigned =
        picked?.source === 'person'
          ? picked
          : decide.assignEntry({
              ...input,
              router: agentPick === null ? await route(session, spec, signal, taskGate) : null,
            });
      if (assigned !== null) assignments.set(session.id, assigned);
      if (assigned !== null && agentPick !== null && assigned.entryId !== agentPick)
        substitutes.set(
          session.id,
          `SUBSTITUTE: entry ${agentPick} was asked for, but it runs on ${assigned.entryId} (${assigned.modelId}): ` +
            assigned.reason,
        );
    },
    assignment: (sessionId) => assignments.get(sessionId) ?? null,
    tier(session) {
      const assigned = assignments.get(session.id);
      return assigned === undefined ? null : { tier: assigned.tier, reason: assigned.reason };
    },
    modelChoice(session) {
      const assigned = assignments.get(session.id);
      return assigned === undefined
        ? { modelId: null, effort: null }
        : { modelId: assigned.modelId, effort: assigned.effort };
    },
    explain(sessionId) {
      const assigned = assignments.get(sessionId);
      return assigned === undefined ? null : explainAssignment(assigned, ladder, catalogue);
    },
    async judge({ sessionId, spec, session, turn, parts, signal }) {
      const current = assignments.get(sessionId);
      if (current === undefined) return null;
      if (stuck.delete(sessionId)) return 'supervisor-stuck';
      if (turn?.status !== 'done') return null;
      if (failedCheck(parts)) return 'verifier-failed';
      if (!WORKING_ROLES.has(spec.role) || !untested(parts)) return null;
      const reviewer = reviewEntryFor(current, ladder, catalogue, gate);
      if (reviewer === null) return null;
      // A5.48: the review reads the task's edits (its tool calls' inputs), not the agent's account of them.
      const change = diffFromSteps(turn.steps);
      const prompt = reviewPrompt(spec.task, {
        diff: change.text === '' ? null : change.text,
        truncated: change.truncated,
        finalWords: finalText(turn),
      });
      try {
        const verdict = parseReview(
          await answerOf(model, {
            ledger: session.ledger,
            tier: { tier: reviewer.tier, reason: LADDER_REVIEW_REASON },
            modelId: reviewer.modelId,
            effort: reviewer.effort,
            system: prompt.system,
            messages: userMessage(prompt.user),
            tools: [],
            signal,
          }),
        );
        return verdict !== null && !verdict.pass ? 'review-rejected' : null;
      } catch {
        return null;
      }
    },
    fail: apply,
    supervisorStuck(sessionId) {
      if (assignments.has(sessionId)) stuck.add(sessionId);
    },
    substitute: (sessionId) => substitutes.get(sessionId) ?? null,
  };
}

/** What the subagent is told when it tries again one entry up. */
export function retryMessage(failure: LadderFailure, decision: ClimbDecision): string {
  const why =
    failure === 'verifier-failed'
      ? 'the checks on your work failed'
      : failure === 'review-rejected'
        ? 'a review found that your work does not do what the task asked'
        : 'you were marked stuck';
  const where = decision.kind === 'climb' ? ' You now run on a more capable model.' : '';
  return `Your last attempt did not pass: ${why}.${where} Look at what went wrong, fix it, and finish the task.`;
}

/**
 * After a subagent's turn: judge it, and while it failed, move it up one entry and run it again (at most once per
 * entry, so never past the list). `rerun` starts the next turn with the retry message; `changed` lets the crew redraw
 * the card. Returns the last turn, and why it parked when it did.
 */
export async function climbAfterTurn(input: {
  readonly routing: LadderRouting;
  readonly spec: SubagentSpec;
  readonly session: AgentSession;
  readonly first: Turn | null;
  readonly parts: Part[];
  readonly rerun: (message: string) => Promise<Turn>;
  readonly changed: () => void;
  readonly signal: AbortSignal;
}): Promise<{ readonly turn: Turn | null; readonly parked: string | null }> {
  const { routing, spec, session, signal } = input;
  let turn = input.first;
  const limit = routing.config.ladder.entries.length + 1;
  for (let attempt = 0; attempt < limit && !signal.aborted; attempt += 1) {
    const parts = [...input.parts];
    const failure = await routing.judge({ sessionId: session.id, spec, session, turn, parts, signal });
    if (failure === null) return { turn, parked: null };
    const decision = routing.fail(session.id, failure);
    input.changed();
    if (decision === null) return { turn, parked: null };
    if (decision.kind === 'park') return { turn, parked: decision.reason };
    input.parts.length = 0;
    turn = await input.rerun(retryMessage(failure, decision));
  }
  return { turn, parked: null };
}
