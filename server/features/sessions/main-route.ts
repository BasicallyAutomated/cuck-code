/**
 * Main-turn Auto (A2.39 for the main turn; question 2026-11-22, the parity build's decision): the routing ladder
 * that places each subagent (./ladder.ts) also places a session's OWN reply. For each message the Fast router reads
 * the organisation's list and picks ONE entry (model + effort) from the message's words, the same prompt, parser and
 * assignment the crew uses (`routerPrompt`, `parseRouterAnswer`, `assignEntry`), billed as the `fast` role:
 *
 *   - `modelId: 'auto'` (`/model auto`, the hub's `auto`): routed, whatever the session's routing mode;
 *   - no model picked and the session's routing mode on (its own, else its project's, else on: the shipped default):
 *     routed. This changes what a session without a pick runs on: the router's entry instead of the host's default;
 *   - a model the person picked: it always wins (no router call) — Frontier's `person` way in, as before;
 *   - routing mode off and no pick: the host's default (and the supervisor's stronger model), as before.
 *
 * A failed reply (its turn failed, or the model refused) or the supervisor's stronger-model rung moves the NEXT reply
 * of the session up one entry (`climbLadder`, never two; past the top it stays there and says so) instead of routing
 * it again; after that the router places replies afresh. Frontier entries stay closed to the router (its tier's caps
 * hold: only a person opens them), and the billing still records every hop of a call. The entry and the one line why
 * are emitted at the start of the reply as a `model_route` part (src/api/contract/agent-parts.ts).
 *
 * Kept per process: the last reply's entry and outcome per session (a relaunch routes afresh).
 */
import { randomUUID } from 'node:crypto';
import type { AgentSession, ModelPort, ModelRequest, Turn } from '@cuckcode/agent-runtime';
import { LADDER_ROUTER_REASON, type LadderConfig } from '@cuckcode/agent-runtime/subagents';
import {
  assignEntry,
  climbLadder,
  parseRouterAnswer,
  routerModelFor,
  routerPrompt,
  type LadderAssignment,
} from '@cuckcode/model-routing';
import { AUTO_MODEL_ID, type CodeEffort, type ModelRoutePart } from '../../../src/api/contract/index.ts';
import type { AppServices } from '../../core/module.ts';

/** A message's model and effort as the person (or the hub) picked them (absent: not picked). */
export interface TurnChoice {
  readonly modelId?: string;
  readonly effort?: CodeEffort;
}

/** What routing made of one message: the choice the turn runs with, and the entry when Auto placed it. */
export interface MainRoute {
  readonly choice: TurnChoice;
  /** The entry the reply runs on (null: no routing — a person's pick, routing off, or no open entry). */
  readonly assignment: LadderAssignment | null;
  /** The part the reply starts with (null with no assignment). */
  readonly part: ModelRoutePart | null;
}

/** What the verifier swaps for a mutant (the shipped routing swaps nothing). */
export interface MainRouteSeams {
  /** Whether a failed reply moves the next one up one entry (always; false is the proof's mutant). */
  climbAfterFailure(): boolean;
}

export const mainRouteSeams: MainRouteSeams = { climbAfterFailure: () => true };

export function resetMainRouteSeams(): void {
  mainRouteSeams.climbAfterFailure = () => true;
}

interface LastReply {
  readonly assignment: LadderAssignment;
  /** Why the reply did not do its work (null: it did, or is still running). */
  failed: 'failed' | 'refused' | null;
}

const LAST = new WeakMap<AppServices, Map<string, LastReply>>();

function lastOf(services: AppServices): Map<string, LastReply> {
  let map = LAST.get(services);
  if (map === undefined) {
    map = new Map();
    LAST.set(services, map);
  }
  return map;
}

/** Whether a message asks to be routed: `auto`, or no pick while the session's routing mode is on. */
export const wantsAuto = (choice: TurnChoice, mode: LadderConfig['mode']): boolean =>
  choice.modelId === AUTO_MODEL_ID || (choice.modelId === undefined && mode === 'on');

/** The choice without the literal `auto` (what a path that cannot route — a peer, Claude Code — runs with). */
export function withoutAuto(choice: TurnChoice): TurnChoice {
  if (choice.modelId !== AUTO_MODEL_ID) return choice;
  return choice.effort === undefined ? {} : { effort: choice.effort };
}

async function answerOf(model: ModelPort, request: ModelRequest): Promise<string> {
  let text = '';
  for await (const event of model.stream(request)) if (event.type === 'text.delta') text += event.text;
  return text;
}

/** One Fast router call over the list for the message's words (null: it did not answer usably). */
async function askRouter(
  session: AgentSession,
  content: string,
  config: LadderConfig,
  model: ModelPort,
  signal: AbortSignal,
) {
  const { ladder, catalogue } = config;
  const prompt = routerPrompt(
    ladder,
    catalogue,
    { title: session.title, task: content, role: 'main agent (the session itself)', paths: [] },
    config.gate ?? {},
  );
  const routerModel = routerModelFor(ladder, catalogue, config.gate ?? {}, config.routerModelId ?? null);
  try {
    const request: ModelRequest = {
      ledger: session.ledger,
      tier: { tier: 'fast', reason: LADDER_ROUTER_REASON },
      modelId: routerModel,
      system: prompt.system,
      messages: [{ role: 'user', content: [{ type: 'text', text: prompt.user }] }],
      tools: [],
      signal,
    };
    return parseRouterAnswer(await answerOf(model, request), ladder);
  } catch {
    return null;
  }
}

const FAILURE_WORDS = {
  failed: 'failed',
  refused: 'was refused by the model',
  supervisor: 'was marked for a stronger model',
};

/** The last reply's entry moved up one (null: nothing to climb from, or the list changed under it). */
function climbed(last: LastReply | undefined, supervisorStronger: boolean, config: LadderConfig) {
  if (last === undefined || !mainRouteSeams.climbAfterFailure()) return null;
  const why = last.failed ?? (supervisorStronger ? 'supervisor' : null);
  if (why === null) return null;
  const { ladder, catalogue } = config;
  if (ladder.entries[last.assignment.index]?.id !== last.assignment.entryId) return null;
  const words = `the last reply ${FAILURE_WORDS[why]} on ${last.assignment.entryId}`;
  const decision = climbLadder(last.assignment, ladder, catalogue, 'supervisor-stuck', config.gate ?? {});
  if (decision.kind === 'park')
    return { ...last.assignment, failures: decision.failures, reason: `${words}; it stays there: ${decision.reason}` };
  const up = decision.kind === 'climb' ? 'up one entry' : 'one more try before frontier';
  return { ...decision.assignment, reason: `escalation: ${words}, ${up}` };
}

/**
 * The choice one message's turn runs with. `supervisorModel` is the supervisor's stronger model for the session (it
 * climbs one entry under Auto; without Auto the caller applies it as before). Never throws: a router that fails falls
 * back to the rules' entry, and a list with no open entry runs on the host's default.
 */
export async function routeMainTurn(
  services: AppServices,
  input: {
    readonly session: AgentSession;
    readonly content: string;
    readonly choice: TurnChoice;
    readonly config: LadderConfig;
    /** False: this hosting never routes (`auto` is dropped, the host's default answers). */
    readonly routes?: boolean;
    readonly model: ModelPort;
    readonly supervisorModel: string | null;
    readonly signal: AbortSignal;
  },
): Promise<MainRoute> {
  const { session, choice, config } = input;
  if (input.routes === false || !wantsAuto(choice, config.mode))
    return { choice: withoutAuto(choice), assignment: null, part: null };
  const last = lastOf(services).get(session.id);
  const assignment =
    climbed(last, input.supervisorModel !== null, config) ??
    assignEntry({
      ladder: config.ladder,
      catalogue: config.catalogue,
      mode: 'on',
      router: await askRouter(session, input.content, config, input.model, input.signal),
      agentPick: null,
      personPick: null,
      rule: { tier: 'standard', reason: 'the router did not place this reply' },
      gate: config.gate ?? {},
    });
  if (assignment === null) {
    lastOf(services).delete(session.id);
    return { choice: withoutAuto(choice), assignment: null, part: null };
  }
  lastOf(services).set(session.id, { assignment, failed: null });
  const effort = choice.effort ?? assignment.effort;
  const source = assignment.source === 'router' || assignment.source === 'escalation' ? assignment.source : 'rule';
  return {
    choice: { modelId: assignment.modelId, effort },
    assignment,
    part: {
      type: 'model_route',
      id: randomUUID(),
      entryId: assignment.entryId,
      position: assignment.index + 1,
      entries: config.ladder.entries.length,
      modelId: assignment.modelId,
      effort,
      source,
      reason: assignment.reason,
    },
  };
}

/** A routed reply ended: a failed turn or a refusal moves the session's next reply up one entry. */
export function mainTurnEnded(services: AppServices, sessionId: string, turn: Turn | null, threw = false): void {
  const last = lastOf(services).get(sessionId);
  if (last === undefined) return;
  const refused = turn?.steps.some((step) => step.kind === 'model' && step.stopReason === 'refusal') === true;
  last.failed = refused ? 'refused' : threw || turn?.status === 'failed' ? 'failed' : null;
}
