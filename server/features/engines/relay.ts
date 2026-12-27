/**
 * The relay between a session and its outside engine (design § Claude Code and this app talking to each other, 2):
 * the engine's words and tool calls go to the session's transcript, each permission prompt becomes the same
 * `permission_request` card the runtime's own gate draws (and waits for the person, or `auto`'s reviewer, through
 * `decide`), and each cost the engine reports goes on the ledger marked as REPORTED by that engine.
 *
 * The person's messages go the other way through `ExternalEnginePort.send`. Nothing here knows which engine it is
 * relaying: both adapters speak the same events.
 */
import type {
  EngineEvent,
  EngineHandle,
  ExternalEngineKind,
  ExternalEnginePort,
  PersonDecision,
} from '@cuckcode/agent-runtime';
import type { MessagePart, PermissionAction, PermissionRequestPart } from '../../../src/api/contract/index.ts';

type QuestionPart = Extract<MessagePart, { type: 'question' }>;

/** A cost as the engine reported it (never measured by this server). */
export interface ReportedCost {
  readonly engine: ExternalEngineKind;
  /** The account billed here; null for an engine a paired peer runs with its own account (L.23). */
  readonly accountId: string | null;
  readonly modelId: string | null;
  readonly costUsd: number | null;
  /** Input read fresh (not from a cache); the cached parts are below, and the ledger row holds their sum. */
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens?: number;
  readonly cacheWriteTokens?: number;
  /** The turn's duration as the engine reports it; null or absent when it does not. */
  readonly latencyMs?: number | null;
  /** False on a subscription: the figure is the equivalent cost, not billed (a subscription is a flat price). */
  readonly billed: boolean;
  /** What this sink's `step` already booked of `costUsd` (the engine's `cost.step` events): the rest is the settle. */
  readonly bookedUsd?: number;
}

/** One model message of a reply, booked as it lands (the engine's `cost.step`), priced from the catalogue. */
export interface ReportedStep {
  readonly engine: ExternalEngineKind;
  readonly accountId: string | null;
  readonly modelId: string | null;
  readonly costUsd: number | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly billed: boolean;
}

export interface ReportedCostSink {
  record(cost: ReportedCost): Promise<void>;
  /** Books a step as it lands. A sink without it leaves the steps out, and each result is booked whole. */
  step?(step: ReportedStep): Promise<void>;
}

/** Who made an engine's call and which call it was (a tool step's `by` and `inputKey`). */
export interface EngineToolCall {
  readonly by?: string;
  readonly inputKey?: string;
}

/** Where the transcript goes (the sessions server's store; a test's array). */
export interface RelaySink {
  text(delta: string): void;
  /** The engine's reasoning (a whole block or a delta). Optional: a sink that leaves it out drops it. */
  thinking?(delta: string): void;
  /**
   * `detail`: a failed call's answer (what went wrong), when the engine said. `call`: which of the engine's subagents
   * made it (`by`) and a digest of its whole input (`inputKey`), when the engine says (the step's fields of those names).
   */
  tool(name: string, target: string, ok: boolean | null, detail?: string, call?: EngineToolCall): void;
  /** A card was drawn (pending) or settled (allowed / denied). */
  card(part: PermissionRequestPart): void;
  /** The engine asked the person a question (a question card, answered by their next message). Optional. */
  question?(part: QuestionPart): void;
  /**
   * The engine named its own session (Claude Code's `init`): what the next run resumes, and the model it said it runs
   * on (null when it did not say). Optional.
   */
  started?(engineSessionId: string, modelId: string | null): void;
  /**
   * The engine took the oldest message the person sent while it worked (steering: ./run.ts › oneTurn), here, between
   * its steps. Optional.
   */
  landed?(): void;
  /**
   * The engine compacted its own conversation, with the sizes it reported (Claude Code's `compact_boundary`).
   * Optional: a sink that leaves it out shows no divider.
   */
  compacted?(event: Extract<EngineEvent, { type: 'compacted' }>): void;
  /**
   * The engine's own background agents (Claude Code's background Agent tasks, an Ultracode workflow) are still running
   * after an answer (true), or none are (false): the turn is busy, not stalled, while they work. Optional.
   */
  background?(running: boolean): void;
}

export interface RelayOptions {
  readonly sink: RelaySink;
  /** The person's (or `auto`'s reviewer's) answer to a card. It never throws: a failure is a `deny`. */
  readonly decide: (card: PermissionRequestPart) => Promise<PersonDecision>;
  readonly costs: ReportedCostSink;
  readonly accountId: string | null;
  readonly billed: boolean;
  readonly cwd: string;
  /**
   * The person approved the engine's plan (Claude Code's `ExitPlanMode`): the engine leaves plan mode now, and the
   * session must too, or the next message starts the engine in plan mode again.
   */
  readonly onPlanApproved?: () => Promise<void>;
}

export interface RelaySummary {
  readonly engineSessionId: string | null;
  readonly state: 'done' | 'stopped' | 'failed';
  readonly error: string | null;
  /** The sum of what the engine reported (null when it reported no cost at all). */
  readonly reportedCostUsd: number | null;
  readonly cards: number;
  /** The run ended because the account ran out of usage (`EngineEvent` `ended.limit`); absent otherwise. */
  readonly limit?: { readonly resetsAt: string | null };
}

/** What the engine's tool is asking to do, in the cards' three kinds. */
export function actionOf(tool: string): PermissionAction {
  const name = tool.toLowerCase();
  if (/(^|[^a-z])(git|commit|push|branch)([^a-z]|$)/.test(name)) return 'vcs';
  if (/(bash|shell|exec|run|command|terminal)/.test(name)) return 'execute';
  return 'edit';
}

export function cardFor(event: Extract<EngineEvent, { type: 'permission' }>, cwd: string): PermissionRequestPart {
  // A plan to approve: the card shows it whole, and a plan is approved (or not) each time, never for the session.
  if (event.plan !== undefined)
    return {
      type: 'permission_request',
      id: event.requestId,
      action: 'edit',
      tool: event.tool,
      target: event.target,
      cwd: null,
      sessionRule: '',
      options: ['allow_once', 'deny'],
      status: 'pending',
      decision: null,
      plan: event.plan,
    };
  const action = actionOf(event.tool);
  return {
    type: 'permission_request',
    id: event.requestId,
    action,
    tool: event.tool,
    target: event.target,
    cwd: action === 'execute' ? cwd : null,
    sessionRule: event.tool,
    options: ['allow_once', 'allow_session', 'deny'],
    status: 'pending',
    decision: null,
  };
}

/** An engine's questions as question cards (ids from its request), each answered by the person's next message. */
export function questionCardsFor(event: Extract<EngineEvent, { type: 'question' }>): QuestionPart[] {
  return event.questions.map((question, at) => ({
    type: 'question',
    id: `${event.requestId}-${String(at + 1)}`,
    question: question.question,
    options: question.options.map((option, index) => ({
      id: `o${String(index + 1)}`,
      label: option.label,
      description: option.description,
      recommended: false,
    })),
    multiple: question.multiple,
    allowText: true,
    askedBy: null,
    status: 'pending',
    answer: null,
  }));
}

/** Relays one run until it ends. Costs are recorded as they are reported, so a crash keeps what came before. */
export async function relayRun(
  port: ExternalEnginePort,
  handle: EngineHandle,
  options: RelayOptions,
): Promise<RelaySummary> {
  let engineSessionId: string | null = null;
  let reported: number | null = null;
  let cards = 0;
  const answering: Promise<void>[] = [];
  for await (const event of handle.events) {
    switch (event.type) {
      case 'started':
        engineSessionId = event.engineSessionId;
        options.sink.started?.(event.engineSessionId, event.modelId ?? null);
        break;
      case 'text.delta':
        options.sink.text(event.text);
        break;
      case 'replayed':
        options.sink.landed?.();
        break;
      case 'thinking.delta':
        options.sink.thinking?.(event.text);
        break;
      case 'tool':
        options.sink.tool(event.name, event.target, event.ok, event.detail, {
          ...(event.by === undefined ? {} : { by: event.by }),
          ...(event.inputKey === undefined ? {} : { inputKey: event.inputKey }),
        });
        break;
      case 'permission': {
        cards += 1;
        const card = cardFor(event, options.cwd);
        options.sink.card(card);
        answering.push(answerCard(port, handle, card, options));
        break;
      }
      case 'question':
        for (const card of questionCardsFor(event)) options.sink.question?.(card);
        break;
      case 'compacted':
        options.sink.compacted?.(event);
        break;
      case 'cost.step':
        await options.costs.step?.({
          engine: port.engine,
          accountId: options.accountId,
          modelId: event.modelId,
          costUsd: event.costUsd,
          inputTokens: event.inputTokens,
          outputTokens: event.outputTokens,
          cacheReadTokens: event.cacheReadTokens,
          cacheWriteTokens: event.cacheWriteTokens,
          billed: options.billed,
        });
        break;
      case 'cost':
        if (event.costUsd !== null) reported = (reported ?? 0) + event.costUsd;
        await options.costs.record({
          engine: port.engine,
          accountId: options.accountId,
          modelId: event.modelId,
          costUsd: event.costUsd,
          inputTokens: event.inputTokens ?? 0,
          outputTokens: event.outputTokens ?? 0,
          cacheReadTokens: event.cacheReadTokens ?? 0,
          cacheWriteTokens: event.cacheWriteTokens ?? 0,
          latencyMs: event.durationMs ?? null,
          billed: options.billed,
          // Only what this sink booked itself is settled against (a sink with no `step` books each result whole).
          ...(event.bookedUsd === undefined || options.costs.step === undefined ? {} : { bookedUsd: event.bookedUsd }),
        });
        options.sink.background?.(event.more === true);
        break;
      case 'ended':
        await Promise.allSettled(answering);
        return {
          engineSessionId,
          state: event.reason,
          error: event.error,
          reportedCostUsd: reported,
          cards,
          ...(event.limit === undefined ? {} : { limit: event.limit }),
        };
    }
  }
  await Promise.allSettled(answering);
  return { engineSessionId, state: 'failed', error: 'the engine stopped reporting', reportedCostUsd: reported, cards };
}

async function answerCard(
  port: ExternalEnginePort,
  handle: EngineHandle,
  card: PermissionRequestPart,
  options: RelayOptions,
): Promise<void> {
  const decision = await options.decide(card).catch((): PersonDecision => 'deny');
  options.sink.card({ ...card, status: decision === 'deny' ? 'denied' : 'allowed', decision });
  // An approved plan: the session leaves plan mode before the engine carries the plan out.
  if (card.plan !== undefined && decision !== 'deny') await options.onPlanApproved?.().catch(() => undefined);
  await port.answer(handle, card.id, decision).catch(() => undefined);
}
