/**
 * The server profile's `ModelPort` IS `billedStream` (A1c.4's owed wiring, A2.2, A2.35): every model call an agent
 * makes on the hub is paid by the right pooled account, walks its role's chain inside the tier the router asked for,
 * and lands on the ledger under the feature `AGENT_FEATURE_KEY` with its agent context (session, subagent, task,
 * reviewer check). Nothing here picks a key or writes a row itself: billing does both.
 *
 * Tool output reaches the vendor only inside the untrusted envelope (§ Permission modes: "treats tool output as
 * untrusted").
 *
 * Governance (A4b.1, A4b.2, A4b.4; server/features/governance/model-gate.ts): before a call, the organisation's AI
 * policy and the blocks on the work decide which models the chain may walk (a blocked vendor is skipped with a
 * `blocked` hop, never failed), and its monthly ceiling whether the call runs at all; after it, the data trail gets a
 * row under the call's surface (session, subagent, task, automation run, reviewer check, supervisor), and one per
 * blocked vendor the chain skipped.
 */
import {
  untrusted,
  type LedgerContext,
  type ModelEvent,
  type ModelPort,
  type ModelRequest,
} from '@cuckcode/agent-runtime';
import { CLASSIFIER_TIER_REASON } from '@cuckcode/agent-runtime/checks';
import { LADDER_REVIEW_REASON, LADDER_ROUTER_REASON } from '@cuckcode/agent-runtime/subagents';
import { usableCatalogue, type Capability, type Role } from '@cuckcode/model-routing';
import type { ModelMessage as WireMessage } from '../../core/llm/types.ts';
import {
  billedStream,
  ParkedError,
  type BilledEvent,
  type BilledRequest,
  type BillingDeps,
} from '../accounts/billing.ts';
import { modelGovernance, type ModelGovernance } from '../governance/model-gate.ts';
import { PickedModelError } from '../accounts/picked-model.ts';

/**
 * The ledger feature an agent's calls are filed under by default. A stable identifier, never the brand: the ledger's
 * rows and a feature's own model chain (`ai_model_chains.feature_key`) keep it through a rebrand. Rows written before
 * it had this name are rewritten by ledger migration 0003.
 */
export const AGENT_FEATURE_KEY = 'agent';

export interface BilledModelPortOptions {
  readonly billing: BillingDeps;
  /** The feature key the calls are filed under (default `AGENT_FEATURE_KEY`), which may also pick a feature's own chain. */
  readonly featureKey?: string;
  readonly maxOutputTokens?: number;
  /** The stream, injectable for the verifier (a mutant that drops the context, say). */
  readonly stream?: typeof billedStream;
  /**
   * The call's governance: by default loaded from the billing handle (the person's organisation's policy and blocks,
   * the project's blocks); null turns it off (a verifier's mutant); a value replaces it.
   */
  readonly governance?: ModelGovernance | null;
}

const STOP: Readonly<Record<string, Extract<ModelEvent, { type: 'done' }>['stopReason']>> = {
  stop: 'end_turn',
  length: 'max_tokens',
  tool_calls: 'tool_use',
  filtered: 'refusal',
  other: 'end_turn',
};

/**
 * The role a call plays: a reviewer check bills as `reviewer`, a compaction summary as `summariser`, a tool-less call
 * that asks for the Fast tier (the supervisor's progress check) as `fast`, else `coder`. The Fast call used to walk
 * the coder chain, which has no Fast entry, so every progress check failed (overnight 2026-11-19).
 */
export function roleOf(request: ModelRequest): Role {
  if (request.ledger.kind === 'reviewerCheck') return 'reviewer';
  if (request.tools.length === 0 && request.tier?.reason === 'compaction summary') return 'summariser';
  if (request.tools.length === 0 && request.tier?.tier === 'fast') return 'fast';
  return 'coder';
}

/**
 * What a call was for, as a short machine word the ledger may keep (./ledger/reply-scope.ts › `purpose`), from the
 * tier reason its request gives: only the reasons the runtime names as constants, never the free text an escalation
 * writes. Null: nothing to add (a coder step, a reason not listed here).
 */
export function purposeOf(request: ModelRequest): string | null {
  switch (request.tier?.reason) {
    case LADDER_ROUTER_REASON:
      return 'router';
    case LADDER_REVIEW_REASON:
      return 'ladder-review';
    case CLASSIFIER_TIER_REASON:
      return 'decision';
    case 'compaction summary':
      return 'compaction';
    case 'reviewer check':
      return 'reviewer';
    default:
      return null;
  }
}

/** The request's agent context, with its purpose beside it when it has one (kept in the ledger row's context JSON). */
function billedContext(request: ModelRequest): LedgerContext {
  const purpose = purposeOf(request);
  if (purpose === null) return request.ledger;
  const tagged: LedgerContext = Object.assign({}, request.ledger, { purpose });
  return tagged;
}

export function toWireMessages(request: ModelRequest): WireMessage[] {
  return request.messages.map((message) => ({
    role: message.role,
    content: message.content.map((part) => {
      switch (part.type) {
        case 'text':
          return { type: 'text', text: part.text };
        case 'image':
          return { type: 'image', mimeType: part.mediaType, data: part.data };
        case 'tool_use':
          return { type: 'tool_use', id: part.id, name: part.name, input: part.input };
        case 'tool_result':
          return {
            type: 'tool_result',
            toolUseId: part.toolUseId,
            content: untrusted('tool', part.content),
            isError: part.isError,
          };
      }
    }),
  }));
}

/**
 * A request for a model that cannot read images, with each image left out and said so in words (2026-11-26: a local
 * Qwen without its vision encoder took a screenshot, and every later call of the turn was refused as "it can't do
 * what this message needs (images)": 27 minutes of work ended there, and the image stayed in the history to refuse
 * the next turn too). Only for a PINNED model the catalogue says lacks `images`; a routed call still finds one that
 * reads them, and a model the catalogue does not know keeps its images.
 */
export function withoutImagesFor(request: ModelRequest): ModelRequest {
  const id = request.modelId;
  if (id === null) return request;
  const entry = usableCatalogue().get(id);
  if (entry === undefined || entry.capabilities.includes('images')) return request;
  if (!request.messages.some((message) => message.content.some((part) => part.type === 'image'))) return request;
  const note = `[An image was left out here: ${entry.displayName} cannot read images. Rely on the text that came with it, or ask the person for a model that can see images.]`;
  return {
    ...request,
    messages: request.messages.map((message) => ({
      ...message,
      content: message.content.map((part) => (part.type === 'image' ? { type: 'text' as const, text: note } : part)),
    })),
  };
}

function needsOf(request: ModelRequest): Capability[] {
  const needs: Capability[] = [];
  if (request.tools.length > 0) needs.push('tools');
  if (request.messages.some((message) => message.content.some((part) => part.type === 'image'))) needs.push('images');
  return needs;
}

function parseInput(text: string): unknown {
  try {
    return JSON.parse(text === '' ? '{}' : text) as unknown;
  } catch {
    return { _unparsed: text };
  }
}

/**
 * A check every request passes before it reaches a vendor (A3.19's canary guard, kept apart in
 * server/features/project-secrets/canary/guard.ts): one per app, found by the app's sealing key, which every billed
 * call carries (`billing.env.key`). A guard refuses by throwing; nothing is sent and nothing is billed.
 */
export type ModelRequestGuard = (request: ModelRequest) => Promise<void>;
const requestGuards = new WeakMap<Buffer, ModelRequestGuard>();

export function setModelRequestGuard(key: Buffer, guard: ModelRequestGuard | null): void {
  if (guard === null) requestGuards.delete(key);
  else requestGuards.set(key, guard);
}

export function billedModelPort(options: BilledModelPortOptions): ModelPort {
  const stream = options.stream ?? billedStream;
  const featureKey = options.featureKey ?? AGENT_FEATURE_KEY;
  return routedModelPort({
    stream: (billed) => stream(options.billing, billed),
    guardKey: options.billing.env.key,
    featureKey,
    ...(options.maxOutputTokens === undefined ? {} : { maxOutputTokens: options.maxOutputTokens }),
    governance: (request) =>
      options.governance === undefined
        ? modelGovernance(
            options.billing.env.db,
            {
              orgId: options.billing.actor.orgId,
              userId: options.billing.actor.userId,
              projectId: request.ledger.projectId,
              context: request.ledger,
              featureKey,
            },
            options.billing.env.now,
          )
        : Promise.resolve(options.governance),
  });
}

/**
 * The port over any billing stream (the hub's `billedStream`, the engine's routing copy: ../engine/routing-copy.ts),
 * with its governance answered by `governance` (the hub's database, or the copy's answer).
 */
export interface RoutedModelPortOptions {
  readonly stream: (request: BilledRequest) => AsyncGenerator<BilledEvent>;
  /** The key the request guard is found by (the app's sealing key); null: no guard. */
  readonly guardKey: Buffer | null;
  readonly governance: (request: ModelRequest) => Promise<ModelGovernance | null>;
  readonly featureKey?: string;
  readonly maxOutputTokens?: number;
}

/** What the reasoning says while a model server of the person's own gets its model ready (providers/openai.ts). */
export const LOCAL_MODEL_WAIT_NOTE: Readonly<Record<'model-starting' | 'model-busy', string>> = {
  'model-starting': 'The local model is starting on its machine (usually 15–60 seconds)…\n\n',
  'model-busy': 'The local model’s machine is finishing another answer first…\n\n',
};

/** The output limit of a call that names none, on a model the catalogue has no limit for. */
const DEFAULT_MAX_OUTPUT_TOKENS = 8192;

export function routedModelPort(options: RoutedModelPortOptions): ModelPort {
  const featureKey = options.featureKey ?? AGENT_FEATURE_KEY;
  return {
    // A held call (the loop breaker's one step) reaches the provider, which forces it where its vendor can.
    toolChoice: true,
    async *stream(asked) {
      // A model that cannot read images gets words in their place, not a refusal (see `withoutImagesFor`).
      const request = withoutImagesFor(asked);
      if (options.guardKey !== null) await requestGuards.get(options.guardKey)?.(request);
      let modelId = request.modelId ?? 'unknown';
      let stopReason: Extract<ModelEvent, { type: 'done' }>['stopReason'] = 'end_turn';
      let inputTokens = 0;
      let outputTokens = 0;
      let cacheReadTokens = 0;
      let cacheWriteTokens = 0;
      let billed: Extract<BilledEvent, { type: 'billed' }> | null = null;
      let spoke = false;
      const governance = await options.governance(request);
      // A refusal by the policy or the blocks is the call's ANSWER, said in its words (a `refusal` stop), not a thrown
      // error: the person reads why, and the trail and ledger rows commit with the call's transaction.
      const refused = (reason: string): ModelEvent[] => [
        { type: 'text.delta', text: reason },
        {
          type: 'done',
          stopReason: 'refusal',
          modelId: request.modelId ?? 'none',
          tier: null,
          usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
          hops: [],
        },
      ];
      if (governance !== null && governance.callRefusal !== null) {
        // Refused before any model is asked: nothing is sent anywhere.
        await governance.recordCall({ modelId: null, hops: [], refused: governance.callRefusal });
        yield* refused(governance.callRefusal);
        return;
      }
      const events = options.stream({
        role: roleOf(request),
        featureKey,
        projectId: request.ledger.projectId,
        ...(request.system === '' ? {} : { system: request.system }),
        messages: toWireMessages(request),
        maxOutputTokens: request.maxOutputTokens ?? options.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
        // No limit named: each hop asks its own model's (../accounts/billing.ts), 8,192 only for one not catalogued.
        ...(request.maxOutputTokens === undefined && options.maxOutputTokens === undefined
          ? { upToModelLimit: true }
          : {}),
        needs: needsOf(request),
        ...(request.tier === null ? {} : { tier: request.tier.tier }),
        ...(request.tools.length === 0 ? {} : { tools: request.tools }),
        ...(request.toolChoice === undefined ? {} : { toolChoice: request.toolChoice.tool }),
        context: billedContext(request),
        signal: request.signal,
        ...(governance === null ? {} : { blocked: (id: string) => governance.refusal(id) }),
      });
      try {
        for await (const event of events) {
          switch (event.type) {
            case 'billing':
              modelId = event.modelId;
              break;
            case 'text':
              spoke = true;
              yield { type: 'text.delta', text: event.text };
              break;
            case 'thinking':
              yield { type: 'thinking.delta', text: event.text };
              break;
            case 'status':
              // A local model starting (or finishing the other model's answer): said where the person watches the
              // reply form, the reasoning (shown, never sent back to the model), so the wait reads as a wait. The GPU
              // fleet says where it loads the model, and when it is loaded (the wait is over: nothing to read).
              if (event.status === 'model-ready') yield { type: 'thinking.delta', text: '', waiting: 'model-ready' };
              else if (event.detail !== undefined)
                yield {
                  type: 'thinking.delta',
                  text: `Loading ${event.detail} (the GPU fleet loads a model in 1 to 7 minutes)…\n\n`,
                  waiting: event.status,
                  detail: event.detail,
                };
              else yield { type: 'thinking.delta', text: LOCAL_MODEL_WAIT_NOTE[event.status], waiting: event.status };
              break;
            case 'tool_call.delta':
              yield { type: 'tool_use.delta', index: event.index, id: event.id, name: event.name, input: event.args };
              break;
            case 'tool_call':
              yield { type: 'tool_use', id: event.id, name: event.name, input: parseInput(event.input) };
              break;
            case 'usage':
              inputTokens = event.inputTokens;
              outputTokens = event.outputTokens;
              cacheReadTokens = event.cacheReadTokens ?? 0;
              cacheWriteTokens = event.cacheWriteTokens ?? 0;
              break;
            case 'done':
              stopReason = request.signal.aborted ? 'cancelled' : (STOP[event.reason] ?? 'end_turn');
              break;
            case 'billed':
              billed = event;
              break;
          }
        }
      } catch (error) {
        // The person's picked model could not run, and nothing ran in its place (../accounts/picked-model.ts): the
        // step says why in its words and the turn ends failed with them, keeping the work before it.
        if (error instanceof PickedModelError && !request.signal.aborted) {
          yield { type: 'text.delta', text: spoke ? `\n\n${error.message}` : error.message };
          yield {
            type: 'done',
            stopReason: 'error',
            modelId: 'none',
            tier: null,
            usage: { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens },
            hops: [],
            failure: { code: 'model_unavailable', message: error.message },
          };
          return;
        }
        // Every model this work could use was blocked: the trail says so (the hops are on the ledger row).
        if (governance === null || !(error instanceof ParkedError) || error.why !== 'blocked') throw error;
        await governance.recordCall({ modelId: null, hops: [], refused: error.message });
        yield* refused(error.message);
        return;
      }
      if (governance !== null && billed !== null)
        await governance.recordCall({ modelId: billed.modelId, hops: billed.hops, refused: null });
      yield {
        type: 'done',
        stopReason,
        modelId: billed?.modelId ?? modelId,
        tier: billed?.tier ?? null,
        usage: { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens },
        hops: billed?.hops ?? [],
      };
    },
  };
}
