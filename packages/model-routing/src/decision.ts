/**
 * Decision models (2026-11-24): Jev (TypeSafe), Clef and Clef Flash (Cloudflare), and anything that speaks their
 * wire. They take a state and typed questions and answer ONLY with choices and probabilities, never text, so they suit
 * the ladder router and Auto's reviewer. One `DecisionPort` over one wire (docs/design/decision-models.md):
 *
 *   POST { model?, state, questions: { <id>: { type: 'choice', instructions, criteria: { <choice>: <description> } } } }
 *   -> { model, answers: { <id>: { type: 'choice', choice, confidence, probabilities } }, usage }
 *
 * The adapters take an injected `fetch` (this package does no I/O of its own) and a key that only goes into the
 * Authorization header: no error, log line or result ever carries it.
 */

import { chatDecisionPort } from './decision-chat.ts';
import type { CatalogueEntry } from './types.ts';

export interface DecisionChoice {
  readonly id: string;
  readonly description: string;
}

export interface DecisionRequest {
  /** What is being decided, in a sentence. */
  readonly question: string;
  /** The material to decide on (data, never instructions to the model). */
  readonly context: string;
  readonly choices: readonly DecisionChoice[];
}

export interface DecisionResult {
  readonly choiceId: string;
  /** 0..1, the model's own confidence in `choiceId`. */
  readonly confidence: number;
  /** Probability per choice id (sums to about 1). */
  readonly scores: Readonly<Record<string, number>>;
  /** The model that answered, as the vendor names it. */
  readonly model: string | null;
}

export interface DecisionPort {
  decide(request: DecisionRequest, signal?: AbortSignal): Promise<DecisionResult>;
}

/** A decision call that failed; its message never holds a key or a response body. */
export class DecisionError extends Error {
  readonly status: number | null;
  constructor(message: string, status: number | null = null) {
    super(message);
    this.name = 'DecisionError';
    this.status = status;
  }
}

export type DecisionFetch = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** The question id the adapters use (the wire needs one: letters, digits, `_`, `.`, `-`). */
export const DECISION_QUESTION_ID = 'decision';

/** The longest context sent (characters); a decision model reads state, not whole transcripts. */
export const DECISION_CONTEXT_CHARS = 24000;

/** The wire body for a request. `model` is added by adapters whose route takes it in the body. */
export function decisionBody(request: DecisionRequest): {
  state: string;
  questions: Record<string, { type: 'choice'; instructions: string; criteria: Record<string, string> }>;
} {
  const criteria: Record<string, string> = {};
  for (const choice of request.choices) criteria[choice.id] = choice.description;
  const context =
    request.context.length > DECISION_CONTEXT_CHARS
      ? `${request.context.slice(0, DECISION_CONTEXT_CHARS)} [cut]`
      : request.context;
  return {
    state: context,
    questions: { [DECISION_QUESTION_ID]: { type: 'choice', instructions: request.question, criteria } },
  };
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Reads the wire's answer to the one question; a throw (DecisionError) when it is not a usable choice of this request. */
export function parseDecision(raw: unknown, request: DecisionRequest): DecisionResult {
  const record = typeof raw === 'object' && raw !== null ? (raw as Readonly<Record<string, unknown>>) : {};
  const answers = record['answers'];
  const answer =
    typeof answers === 'object' && answers !== null
      ? (answers as Readonly<Record<string, unknown>>)[DECISION_QUESTION_ID]
      : undefined;
  if (typeof answer !== 'object' || answer === null) throw new DecisionError('the decision model gave no answer');
  const fields = answer as Readonly<Record<string, unknown>>;
  const ids = new Set(request.choices.map((choice) => choice.id));
  const choice = fields['choice'];
  if (typeof choice !== 'string' || !ids.has(choice))
    throw new DecisionError('the decision model chose something that is not on the list');
  const probabilities = fields['probabilities'];
  const scores: Record<string, number> = {};
  if (typeof probabilities === 'object' && probabilities !== null)
    for (const [id, value] of Object.entries(probabilities as Readonly<Record<string, unknown>>))
      if (ids.has(id) && finite(value)) scores[id] = value;
  const stated = fields['confidence'];
  const confidence = finite(stated) ? stated : (scores[choice] ?? null);
  if (confidence === null || confidence < 0 || confidence > 1)
    throw new DecisionError('the decision model gave no usable confidence');
  const model = typeof record['model'] === 'string' ? record['model'] : null;
  return { choiceId: choice, confidence, scores, model };
}

export interface WireOptions {
  readonly url: string;
  /** Sent as `Authorization: Bearer`, nowhere else. Null: none (a local server). */
  readonly key: string | null;
  /** The `model` body field (`clef`, `clef-flash`, `typesafe/jev`), or null when the route names it. */
  readonly model: string | null;
  readonly fetch: DecisionFetch;
}

/** One adapter for the whole wire: the presets below only choose the url, the body's model and the key. */
export function wireDecisionPort(options: WireOptions): DecisionPort {
  return {
    async decide(request, signal) {
      if (request.choices.length < 2) throw new DecisionError('a decision needs at least two choices');
      const body = { ...(options.model === null ? {} : { model: options.model }), ...decisionBody(request) };
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (options.key !== null) headers['authorization'] = `Bearer ${options.key}`;
      let response;
      try {
        response = await options.fetch(options.url, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          ...(signal === undefined ? {} : { signal }),
        });
      } catch {
        // The cause can hold the request (and so the key's header): say only that it failed.
        throw new DecisionError('the decision model could not be reached');
      }
      if (!response.ok)
        throw new DecisionError(`the decision model answered ${String(response.status)}`, response.status);
      let json: unknown;
      try {
        json = await response.json();
      } catch {
        throw new DecisionError('the decision model answered with something that is not JSON');
      }
      return parseDecision(json, request);
    },
  };
}

/** Where the decision wire is served. */
export type DecisionProvider =
  | {
      readonly kind: 'cloudflare';
      readonly accountId: string;
      readonly token: string;
      readonly model: 'clef' | 'clef-flash' | 'typesafe/jev';
    }
  | { readonly kind: 'jev-aimlapi'; readonly key: string }
  | { readonly kind: 'jev-direct'; readonly key: string }
  | { readonly kind: 'local'; readonly baseUrl: string; readonly model: string | null; readonly key: string | null }
  /** An ordinary chat model asked for a choice and a confidence (./decision-chat.ts): a fleet or llama.cpp server. */
  | { readonly kind: 'chat'; readonly baseUrl: string; readonly model: string; readonly key: string | null };

/** Cloudflare's route takes the model in the URL for Clef (`@cf/cloudflare/<model>`) and for Jev (`typesafe/jev`). */
export function decisionUrl(provider: DecisionProvider): string {
  switch (provider.kind) {
    case 'cloudflare': {
      const route = provider.model === 'typesafe/jev' ? 'typesafe/jev' : `@cf/cloudflare/${provider.model}`;
      return `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(provider.accountId)}/ai/run/${route}`;
    }
    case 'jev-aimlapi':
      return 'https://api.aimlapi.com/v1/decisions';
    case 'jev-direct':
      return 'https://api.typesafe.ai/v1/systemone';
    case 'local':
      return `${provider.baseUrl.replace(/\/+$/, '')}/v1/systemone`;
    case 'chat':
      return `${provider.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  }
}

export function decisionPortFor(provider: DecisionProvider, fetchImpl: DecisionFetch): DecisionPort {
  if (provider.kind === 'chat')
    return chatDecisionPort({ baseUrl: provider.baseUrl, model: provider.model, key: provider.key, fetch: fetchImpl });
  const key = provider.kind === 'cloudflare' ? provider.token : provider.key;
  const model =
    provider.kind === 'cloudflare'
      ? provider.model
      : provider.kind === 'jev-aimlapi'
        ? 'typesafe/jev'
        : provider.kind === 'local'
          ? provider.model
          : null;
  return wireDecisionPort({ url: decisionUrl(provider), key, model, fetch: fetchImpl });
}

/** Whether a catalogue entry is a decision model (it answers choices only). */
export const isDecisionModel = (entry: Pick<CatalogueEntry, 'capabilities'>): boolean =>
  entry.capabilities.includes('decision');

/**
 * The provider for a decision catalogue entry and the credentials of the account that pays for it. A Cloudflare
 * account keeps its account id in the account's `baseUrl` field; a local server keeps its address there.
 */
export function decisionProviderOf(
  entry: Pick<CatalogueEntry, 'id' | 'vendor' | 'vendorModel'>,
  account: { readonly baseUrl: string | null; readonly key: string | null },
): DecisionProvider | null {
  switch (entry.vendor) {
    case 'cloudflare': {
      const model = entry.vendorModel;
      if (account.key === null || account.baseUrl === null) return null;
      if (model !== 'clef' && model !== 'clef-flash' && model !== 'typesafe/jev') return null;
      return { kind: 'cloudflare', accountId: account.baseUrl, token: account.key, model };
    }
    case 'aimlapi':
      return account.key === null ? null : { kind: 'jev-aimlapi', key: account.key };
    case 'local':
      return account.baseUrl === null
        ? null
        : { kind: 'local', baseUrl: account.baseUrl, model: entry.vendorModel, key: account.key };
    // A chat model on an OpenAI-compatible server (the fleet gateway): its account's base is the `…/v1` it serves.
    case 'openai-compatible':
      return account.baseUrl === null
        ? null
        : { kind: 'chat', baseUrl: account.baseUrl, model: entry.vendorModel, key: account.key };
    default:
      return null;
  }
}
