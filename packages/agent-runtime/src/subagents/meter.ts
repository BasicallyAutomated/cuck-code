/**
 * The spend meter: what each session's model calls cost, read off the stream as it passes (A2.6's cost roll-up and
 * budgets). It wraps the host's `ModelPort` and changes nothing it carries: the host's port still bills the call
 * (the old hosted build: `billedStream` writes the ledger row under the request's `LedgerContext`); the meter only keeps the
 * running sums the crew needs to stop a subagent at its budget and to show its spend on its card.
 *
 * Before each call it asks the crew's `beforeCall` (a budget spent, a pause): `{ go: false }` ends the call at once
 * with a `cancelled` stop, which the loop turns into a stopped turn; the crew aborts the turn's signal with the
 * reason. A price the catalogue does not know is counted as unpriced, never as zero.
 */
import { catalogueOf, costOf, type Catalogue, type Tier } from '@cuckcode/model-routing';
import type { LedgerContext } from '../types.ts';
import type { ModelEvent, ModelPort, ModelRequest, ModelUsage } from '../ports.ts';

/** The session a ledger context belongs to: a subagent's own session, else the session (or project) itself. */
export function sessionOfContext(context: LedgerContext): string {
  switch (context.kind) {
    case 'subagent':
      return context.subagentId;
    case 'session':
    case 'task':
    case 'reviewerCheck':
      return context.sessionId;
    case 'project':
      return `project:${context.projectId}`;
    case 'automationRun':
      return `run:${context.runId}`;
  }
}

/** What one call cost, in US dollars, or null when the model has no known price. */
export type PriceCall = (modelId: string, usage: ModelUsage) => number | null;

/** Prices from a model-routing catalogue (the shipped one by default). */
export function cataloguePrice(catalogue: Catalogue = catalogueOf()): PriceCall {
  return (modelId, usage) => {
    const entry = catalogue.get(modelId);
    return entry === undefined ? null : costOf(entry, usage);
  };
}

export interface CallRecord {
  readonly sessionId: string;
  readonly context: LedgerContext;
  readonly modelId: string;
  /** The tier the call ran in, as the billed port reported it (a Frontier cap counts these). */
  readonly tier: Tier | null;
  readonly costUsd: number | null;
  readonly usage: ModelUsage;
}

export type CallGate = (sessionId: string, signal: AbortSignal) => Promise<{ readonly go: boolean }>;

export interface SpendMeter {
  /** The port the runtime is given: the host's port, metered. */
  wrap(model: ModelPort): ModelPort;
  /** Dollars spent by this session's own calls (not its subagents'). */
  spentBy(sessionId: string): number;
  /** Calls by this session whose price was unknown. */
  unpricedCalls(sessionId: string): number;
  /** Model calls this session has made (a step budget counts these). */
  callsBy(sessionId: string): number;
  /** The tokens this session's own calls used (a worker card's figure). */
  usageBy(sessionId: string): ModelUsage;
  /** How it prices a call (the worker-spend estimate prices the parent-alone figure the same way). */
  readonly price: PriceCall;
  /** Every finished call, in order. */
  readonly records: readonly CallRecord[];
  /** Installs who is asked before each call (one at a time; the crew's). Returns the uninstall. */
  setGate(gate: CallGate): () => void;
  /** Hears each finished call. Returns the unsubscribe. */
  onCall(listener: (record: CallRecord) => void): () => void;
}

const ZERO_USAGE: ModelUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

export function createSpendMeter(options: { readonly price?: PriceCall } = {}): SpendMeter {
  const price = options.price ?? cataloguePrice();
  const spent = new Map<string, number>();
  const unpriced = new Map<string, number>();
  const calls = new Map<string, number>();
  const usages = new Map<string, ModelUsage>();
  const records: CallRecord[] = [];
  const listeners = new Set<(record: CallRecord) => void>();
  let gate: CallGate | null = null;

  const add = (map: Map<string, number>, key: string, by: number): void => {
    map.set(key, (map.get(key) ?? 0) + by);
  };

  function settle(request: ModelRequest, done: Extract<ModelEvent, { type: 'done' }>): void {
    const sessionId = sessionOfContext(request.ledger);
    const costUsd = price(done.modelId, done.usage);
    add(calls, sessionId, 1);
    const used = usages.get(sessionId) ?? ZERO_USAGE;
    usages.set(sessionId, {
      inputTokens: used.inputTokens + done.usage.inputTokens,
      outputTokens: used.outputTokens + done.usage.outputTokens,
      cacheReadTokens: used.cacheReadTokens + done.usage.cacheReadTokens,
      cacheWriteTokens: used.cacheWriteTokens + done.usage.cacheWriteTokens,
    });
    if (costUsd === null) add(unpriced, sessionId, 1);
    else add(spent, sessionId, costUsd);
    const record: CallRecord = {
      sessionId,
      context: request.ledger,
      modelId: done.modelId,
      tier: done.tier,
      costUsd,
      usage: done.usage,
    };
    records.push(record);
    for (const listener of listeners) listener(record);
  }

  return {
    records,
    spentBy: (sessionId) => spent.get(sessionId) ?? 0,
    unpricedCalls: (sessionId) => unpriced.get(sessionId) ?? 0,
    callsBy: (sessionId) => calls.get(sessionId) ?? 0,
    usageBy: (sessionId) => usages.get(sessionId) ?? ZERO_USAGE,
    price,
    setGate(next) {
      gate = next;
      return () => {
        if (gate === next) gate = null;
      };
    },
    onCall(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    wrap(model) {
      return {
        async *stream(request) {
          const sessionId = sessionOfContext(request.ledger);
          const verdict = gate === null ? { go: true } : await gate(sessionId, request.signal);
          if (!verdict.go || request.signal.aborted) {
            yield { type: 'done', stopReason: 'cancelled', modelId: 'none', tier: null, usage: ZERO_USAGE, hops: [] };
            return;
          }
          for await (const event of model.stream(request)) {
            if (event.type === 'done') settle(request, event);
            yield event;
          }
        },
      };
    },
  };
}
