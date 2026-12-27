/**
 * Rerankers (A5.40; docs/architecture/knowledge-rerank.md): a cross-encoder reads the query beside each candidate
 * passage and scores how well that passage answers it. Retrieval (words, vectors, symbols) finds candidates fast;
 * the reranker orders the best few dozen of them well. The port sits beside `EmbedderPort`, and like it, it never
 * decides policy: the host governs, caches, prices and records every call (server/features/knowledge-bases/rerank).
 *
 *   RerankerPort               the shape a host calls
 *   FireworksReranker          POST {base}/rerank, `data[]`, an instruction in `task` (default: qwen3-reranker-8b)
 *   CohereCompatibleReranker   POST {base}/rerank, `results[]`, `top_n` (Cohere v2, vLLM, TEI, TRT-LLM, Jina's shape)
 *   VoyageReranker             POST {base}/rerank, `data[]`, `top_k`, `truncation`
 *   TestReranker               deterministic: an oracle, seeded noise or identity order (tests, the eval's control)
 *
 * Every adapter sends only the fields its API declares, cuts each document to `maxDocChars`, sends at most
 * `maxDocsPerCall` per request (more are batched, sent together: a cross-encoder scores each document on its own, so
 * scores of different batches compare), times out, retries a timeout, a 429 or a 5xx once with jitter, and refuses an answer
 * that does not score exactly the documents it sent. A refusal throws: the host's stage then keeps the order it had.
 */

/** One reranked document: its position in the request's `documents`, and its score (higher is better). */
export interface RerankResult {
  readonly index: number;
  readonly score: number;
}

export interface RerankRequest {
  readonly query: string;
  readonly documents: readonly string[];
  /** Only the best `topN` come back (default: all of them). */
  readonly topN?: number;
  /** What "relevant" means here, for a model that takes an instruction (Qwen3's `task`); others ignore it. */
  readonly instruction?: string;
  readonly signal?: AbortSignal;
}

export interface RerankResponse {
  /** Best first; every index once, at most `topN`. */
  readonly results: readonly RerankResult[];
  /** What the vendor counted, or null when it said nothing (the host then estimates and names the gap). */
  readonly usage: { readonly inputTokens: number } | null;
}

export interface RerankerPort {
  /** Stable id recorded with cached scores and ledger rows, e.g. 'fireworks:accounts/fireworks/models/qwen3-reranker-8b'. */
  readonly id: string;
  /** The vendor a governance block or an AI policy names ('fireworks', 'voyage', 'cohere', 'openai', 'local'). */
  readonly vendor: string;
  /** The vendor's model name, as sent. */
  readonly model: string;
  /** More documents than this go in several requests. */
  readonly maxDocsPerCall: number;
  /** Each document is cut to this many characters before it is sent. */
  readonly maxDocChars: number;
  rerank(request: RerankRequest): Promise<RerankResponse>;
}

export const FIREWORKS_RERANK_MODEL = 'accounts/fireworks/models/qwen3-reranker-8b';
export const FIREWORKS_RERANK_BASE = 'https://api.fireworks.ai/inference/v1';
export const VOYAGE_RERANK_MODEL = 'rerank-2.5';
export const VOYAGE_RERANK_BASE = 'https://api.voyageai.com/v1';
export const COHERE_RERANK_MODEL = 'rerank-v5.0-pro';
export const COHERE_RERANK_BASE = 'https://api.cohere.com/v2';
/** About 1k tokens: the chunk's header and its text, enough to judge it. */
export const DEFAULT_MAX_DOC_CHARS = 4_000;
export const DEFAULT_MAX_DOCS_PER_CALL = 50;
export const DEFAULT_RERANK_TIMEOUT_MS = 4_000;

/** Why a rerank call did not answer: the host's stage reads `kind` for its note, never the message. */
export class RerankError extends Error {
  readonly kind: 'timeout' | 'http' | 'parse' | 'count' | 'aborted';
  readonly status: number | null;
  constructor(kind: RerankError['kind'], message: string, status: number | null = null) {
    super(message);
    this.name = 'RerankError';
    this.kind = kind;
    this.status = status;
  }
}

export interface HttpRerankerConfig {
  /** The vendor's key. Empty refuses to construct, unless `keyless` (a local vLLM or TEI that takes none). */
  readonly apiKey: string;
  readonly keyless?: boolean;
  /** The API base (`…/v1`); `/rerank` is appended. */
  readonly baseUrl?: string;
  readonly model?: string;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
  readonly maxDocsPerCall?: number;
  readonly maxDocChars?: number;
  /** The governance vendor (default: the adapter's own). */
  readonly vendor?: string;
  /** Jitter before the one retry, in ms (tests pass 0). */
  readonly retryDelayMs?: () => number;
}

interface WireResult {
  readonly index: number;
  readonly score: number;
}

interface WireAnswer {
  readonly results: readonly WireResult[];
  readonly inputTokens: number | null;
}

const finiteIndex = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value);

/** Every index exactly once and in range, every score a finite number; else a `count` or `parse` refusal. */
function checkedResults(results: readonly WireResult[], sent: number, expected: number): RerankResult[] {
  const seen = new Set<number>();
  for (const result of results) {
    if (!finiteIndex(result.index) || result.index < 0 || result.index >= sent)
      throw new RerankError('parse', 'a rerank result names a document that was not sent');
    if (typeof result.score !== 'number' || !Number.isFinite(result.score))
      throw new RerankError('parse', 'a rerank result has no usable score');
    if (seen.has(result.index)) throw new RerankError('parse', 'a rerank result names a document twice');
    seen.add(result.index);
  }
  if (results.length !== expected)
    throw new RerankError('count', `the reranker scored ${String(results.length)} of ${String(expected)} documents`);
  return results.map((result) => ({ index: result.index, score: result.score }));
}

/** The shared HTTP adapter: bounds, batches, the one retry and the checked answer. */
abstract class HttpReranker implements RerankerPort {
  abstract readonly id: string;
  readonly vendor: string;
  readonly model: string;
  readonly maxDocsPerCall: number;
  readonly maxDocChars: number;
  protected readonly baseUrl: string;
  readonly #config: HttpRerankerConfig;

  protected constructor(config: HttpRerankerConfig, defaults: { vendor: string; model: string; baseUrl: string }) {
    if (config.apiKey.trim().length === 0 && config.keyless !== true) throw new Error('a reranker needs an API key');
    this.#config = config;
    this.vendor = config.vendor ?? defaults.vendor;
    this.model = config.model ?? defaults.model;
    this.baseUrl = (config.baseUrl ?? defaults.baseUrl).replace(/\/+$/, '');
    this.maxDocsPerCall = Math.max(1, config.maxDocsPerCall ?? DEFAULT_MAX_DOCS_PER_CALL);
    this.maxDocChars = Math.max(1, config.maxDocChars ?? DEFAULT_MAX_DOC_CHARS);
  }

  /** The request body for one batch: only the fields the vendor declares. */
  protected abstract body(query: string, documents: readonly string[], instruction: string | undefined): unknown;
  /** The vendor's answer read into results (unchecked) and its token count. */
  protected abstract read(json: unknown): WireAnswer;

  async rerank(request: RerankRequest): Promise<RerankResponse> {
    const documents = request.documents.map((document) => document.slice(0, this.maxDocChars));
    if (documents.length === 0) return { results: [], usage: { inputTokens: 0 } };
    // The batches go out together: a cross-encoder scores each document on its own, so they do not wait on each
    // other, and three sequential round trips would triple a search's wait.
    const starts: number[] = [];
    for (let start = 0; start < documents.length; start += this.maxDocsPerCall) starts.push(start);
    const answers = await Promise.all(
      starts.map(async (start) => {
        const batch = documents.slice(start, start + this.maxDocsPerCall);
        const answer = await this.#post(this.body(request.query, batch, request.instruction), request.signal);
        return { start, answer, results: checkedResults(answer.results, batch.length, batch.length) };
      }),
    );
    const scored: RerankResult[] = [];
    let tokens: number | null = 0;
    for (const { start, answer, results } of answers) {
      for (const result of results) scored.push({ index: result.index + start, score: result.score });
      tokens = tokens === null || answer.inputTokens === null ? null : tokens + answer.inputTokens;
    }
    scored.sort((a, b) => b.score - a.score || a.index - b.index);
    const topN = request.topN === undefined ? scored.length : Math.max(0, Math.floor(request.topN));
    return { results: scored.slice(0, topN), usage: tokens === null ? null : { inputTokens: tokens } };
  }

  async #post(body: unknown, signal: AbortSignal | undefined): Promise<WireAnswer> {
    try {
      return await this.#once(body, signal);
    } catch (error) {
      if (!(error instanceof RerankError) || !retryable(error) || signal?.aborted === true) throw error;
      const delay = this.#config.retryDelayMs?.() ?? 100 + Math.floor(Math.random() * 300);
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
      return this.#once(body, signal);
    }
  }

  async #once(body: unknown, signal: AbortSignal | undefined): Promise<WireAnswer> {
    const doFetch = this.#config.fetch ?? fetch;
    const timeout = AbortSignal.timeout(this.#config.timeoutMs ?? DEFAULT_RERANK_TIMEOUT_MS);
    let response: Response;
    try {
      response = await doFetch(`${this.baseUrl}/rerank`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(this.#config.apiKey.trim() === '' ? {} : { authorization: `Bearer ${this.#config.apiKey}` }),
        },
        body: JSON.stringify(body),
        signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
      });
    } catch (error) {
      if (signal?.aborted === true) throw new RerankError('aborted', 'the rerank call was cancelled');
      if (timeout.aborted) throw new RerankError('timeout', 'the reranker did not answer in time');
      throw new RerankError('http', `the rerank request failed: ${(error as Error).name}`);
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new RerankError('http', `the reranker answered ${String(response.status)}`, response.status);
    }
    let json: unknown;
    try {
      json = await response.json();
    } catch {
      throw new RerankError('parse', 'the reranker answered something that is not JSON');
    }
    return this.read(json);
  }
}

const retryable = (error: RerankError): boolean =>
  error.kind === 'timeout' ||
  (error.kind === 'http' && error.status !== null && (error.status === 429 || error.status >= 500)) ||
  (error.kind === 'http' && error.status === null);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** `[{index, relevance_score}]` under `key` (Fireworks and Voyage: `data`, Cohere: `results`). */
function resultsUnder(json: unknown, key: 'data' | 'results'): WireResult[] {
  if (!isRecord(json) || !Array.isArray(json[key]))
    throw new RerankError('parse', `the reranker's answer has no ${key} list`);
  return (json[key] as unknown[]).map((item) => {
    if (!isRecord(item)) throw new RerankError('parse', 'a rerank result is not an object');
    return { index: item['index'] as number, score: item['relevance_score'] as number };
  });
}

const tokenCount = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : null;

/** Fireworks (`/inference/v1/rerank`): `task` carries the instruction; `return_documents: false` keeps it small. */
export class FireworksReranker extends HttpReranker {
  readonly id: string;
  constructor(config: HttpRerankerConfig) {
    super(config, { vendor: 'fireworks', model: FIREWORKS_RERANK_MODEL, baseUrl: FIREWORKS_RERANK_BASE });
    this.id = `fireworks:${this.model}`;
  }

  protected body(query: string, documents: readonly string[], instruction: string | undefined): unknown {
    return {
      model: this.model,
      query,
      documents,
      top_n: documents.length,
      return_documents: false,
      ...(instruction === undefined || instruction === '' ? {} : { task: instruction }),
    };
  }

  protected read(json: unknown): WireAnswer {
    const usage = isRecord(json) && isRecord(json['usage']) ? json['usage'] : null;
    return {
      results: resultsUnder(json, 'data'),
      inputTokens: usage === null ? null : tokenCount(usage['prompt_tokens'] ?? usage['total_tokens']),
    };
  }
}

/** Cohere's v2 shape, which vLLM, TEI and others serve too: `results[]` and `top_n`; no instruction field. */
export class CohereCompatibleReranker extends HttpReranker {
  readonly id: string;
  constructor(config: HttpRerankerConfig) {
    super(config, { vendor: 'cohere', model: COHERE_RERANK_MODEL, baseUrl: COHERE_RERANK_BASE });
    this.id = `${this.vendor}:${this.model}`;
  }

  protected body(query: string, documents: readonly string[]): unknown {
    return { model: this.model, query, documents, top_n: documents.length };
  }

  protected read(json: unknown): WireAnswer {
    const usage = isRecord(json) && isRecord(json['usage']) ? json['usage'] : null;
    const meta = isRecord(json) && isRecord(json['meta']) ? json['meta'] : null;
    const metaTokens = meta !== null && isRecord(meta['tokens']) ? meta['tokens']['input_tokens'] : undefined;
    return {
      results: resultsUnder(json, 'results'),
      inputTokens: tokenCount(usage?.['prompt_tokens'] ?? usage?.['total_tokens'] ?? metaTokens),
    };
  }
}

/** Voyage (`/v1/rerank`): `data[]`, `top_k`; `truncation` lets it fit an over-long pair instead of refusing. */
export class VoyageReranker extends HttpReranker {
  readonly id: string;
  constructor(config: HttpRerankerConfig) {
    super(config, { vendor: 'voyage', model: VOYAGE_RERANK_MODEL, baseUrl: VOYAGE_RERANK_BASE });
    this.id = `voyage:${this.model}`;
  }

  protected body(query: string, documents: readonly string[]): unknown {
    return { model: this.model, query, documents, top_k: documents.length, truncation: true };
  }

  protected read(json: unknown): WireAnswer {
    const usage = isRecord(json) && isRecord(json['usage']) ? json['usage'] : null;
    return { results: resultsUnder(json, 'data'), inputTokens: tokenCount(usage?.['total_tokens']) };
  }
}

export interface TestRerankerOptions {
  /**
   * `oracle`: `score(query, document)` decides (an eval's perfect reranker);
   * `noise`: seeded random scores (the eval's negative control);
   * `identity`: the order it was given (a reranker that does nothing: the mutant).
   */
  readonly mode: 'oracle' | 'noise' | 'identity';
  readonly score?: (query: string, document: string) => number;
  readonly seed?: number;
  readonly id?: string;
  readonly vendor?: string;
  readonly maxDocsPerCall?: number;
  readonly maxDocChars?: number;
}

/** Mulberry32: a small seeded generator (the same seed scores the same documents the same way). */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** The deterministic reranker. `down = true` rejects like a dead endpoint; `calls` and `sent` record what it saw. */
export class TestReranker implements RerankerPort {
  readonly id: string;
  readonly vendor: string;
  readonly model = 'cc-test-rerank-v1';
  readonly maxDocsPerCall: number;
  readonly maxDocChars: number;
  down = false;
  calls = 0;
  readonly sent: { readonly query: string; readonly documents: readonly string[] }[] = [];
  readonly #options: TestRerankerOptions;

  constructor(options: TestRerankerOptions) {
    this.#options = options;
    this.id = options.id ?? `test:${options.mode}`;
    this.vendor = options.vendor ?? 'local';
    this.maxDocsPerCall = options.maxDocsPerCall ?? DEFAULT_MAX_DOCS_PER_CALL;
    this.maxDocChars = options.maxDocChars ?? DEFAULT_MAX_DOC_CHARS;
  }

  rerank(request: RerankRequest): Promise<RerankResponse> {
    this.calls += 1;
    if (this.down) return Promise.reject(new RerankError('http', 'the test reranker is down', 503));
    const documents = request.documents.map((document) => document.slice(0, this.maxDocChars));
    this.sent.push({ query: request.query, documents });
    const random = seeded((this.#options.seed ?? 1) ^ request.query.length);
    const score = (document: string, index: number): number => {
      switch (this.#options.mode) {
        case 'oracle':
          return (this.#options.score ?? (() => 0))(request.query, document);
        case 'noise':
          return random();
        case 'identity':
          return 1 - index / Math.max(1, documents.length);
      }
    };
    const results = documents
      .map((document, index) => ({ index, score: score(document, index) }))
      .sort((a, b) => b.score - a.score || a.index - b.index);
    const topN = request.topN ?? results.length;
    const tokens = Math.ceil((request.query.length * documents.length + documents.join('').length) / 4);
    return Promise.resolve({ results: results.slice(0, topN), usage: { inputTokens: tokens } });
  }
}
