/**
 * Embeddings (A1b.8): the embedder choice, a deterministic embedder for tests, an API embedder (OpenAI-compatible,
 * behind a key), and the fallback rule. Memory degrades, never breaks: an embedder that is down means a full-text
 * only search, and a memory without a vector is still found by its words.
 */
import { charsAfter, contextLimitOf, fitText, learnChars, learnedChars } from './embed-fit.ts';
import type { EngineDeps } from './engine.ts';
import type { EmbedderPort } from './ports.ts';
import { stem, tokenize } from './text.ts';
import type { Memory } from './types.ts';

/** Each memory is embedded with a short context line (anchor, category, kind): a known way to sharpen retrieval. */
export function embeddingText(memory: Pick<Memory, 'anchor' | 'categoryId' | 'kind' | 'text' | 'toolName'>): string {
  const tool = memory.toolName === null ? '' : ` · ${memory.toolName}`;
  return `[${memory.anchor.kind} · ${memory.categoryId ?? 'general'} · ${memory.kind}${tool}] ${memory.text}`;
}

/**
 * What a search query is FOR, told to an embedder that takes an instruction on the query side (Qwen3-Embedding:
 * `Instruct: <task>\nQuery: <text>`; documents are embedded plain). Measured on 3,200 AutoHUB chunks: +4–8% MRR for
 * every Qwen3 embedder tried. A query-side change only: no stored vector depends on it.
 */
export const CODE_QUERY_INSTRUCTION =
  'Given a developer question, retrieve the code or documentation passages that answer it';
/** The same, for memory recall: the notes remembered about the person, the project and its work. */
export const MEMORY_QUERY_INSTRUCTION =
  'Given a message from a developer, retrieve the remembered notes relevant to it';

/** Whether `model` (a vendor's model name, or a host's id that holds it) is a Qwen3-Embedding model. */
export function takesQueryInstruction(model: string): boolean {
  return /qwen3[-_ ]?embedding/i.test(model);
}

/**
 * The text to embed for a search QUERY with `model`: wrapped in the model's query instruction when it takes one,
 * else the query as it is. Never used for a document or a stored note.
 */
export function embeddingQueryText(model: string, query: string, instruction = CODE_QUERY_INSTRUCTION): string {
  return takesQueryInstruction(model) ? `Instruct: ${instruction}\nQuery: ${query}` : query;
}

/** Never throws: null means "no vector this time" and the caller searches full-text only. */
export async function safeEmbed(
  embedder: EmbedderPort | null,
  texts: readonly string[],
  signal?: AbortSignal,
): Promise<readonly (readonly number[])[] | null> {
  if (embedder === null) return null;
  try {
    const out = await embedder.embed(texts, signal);
    return out.length === texts.length ? out : null;
  } catch {
    return null;
  }
}

function hash32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h;
}

export interface TestEmbedderOptions {
  readonly dimensions?: number;
  /** Words in one cluster map to one dimension: "semantic" neighbours without shared words (a fixture's synonyms). */
  readonly concepts?: Readonly<Record<string, readonly string[]>>;
  /** Exact vectors for exact texts (a fixture that needs a vector of its own). */
  readonly fixed?: ReadonlyMap<string, readonly number[]>;
}

/**
 * The deterministic test embedder (W1 plan § 1, A1b.8): feature hashing of tokens, with concept clusters so
 * paraphrases land near each other, no vendor and no GPU. `down = true` makes it reject like a dead endpoint.
 */
export class TestEmbedder implements EmbedderPort {
  readonly model = 'cc-test-hash-v1';
  readonly dimensions: number;
  down = false;
  calls = 0;
  private readonly canonical = new Map<string, string>();
  private readonly options: TestEmbedderOptions;

  constructor(options: TestEmbedderOptions = {}) {
    this.options = options;
    this.dimensions = options.dimensions ?? 64;
    for (const [concept, words] of Object.entries(options.concepts ?? {})) {
      this.canonical.set(stem(concept), concept);
      for (const word of words) this.canonical.set(stem(word), concept);
    }
  }

  vector(text: string): number[] {
    const fixed = this.options.fixed?.get(text);
    if (fixed !== undefined) return [...fixed];
    const v = new Array<number>(this.dimensions).fill(0);
    for (const token of tokenize(text)) {
      const key = this.canonical.get(token) ?? token;
      const h = hash32(key);
      const index = h % this.dimensions;
      v[index] = (v[index] ?? 0) + 1;
    }
    const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
    return v.map((x) => x / norm);
  }

  embed(texts: readonly string[]): Promise<readonly (readonly number[])[]> {
    this.calls += 1;
    if (this.down) return Promise.reject(new Error('embedder is down'));
    return Promise.resolve(texts.map((t) => this.vector(t)));
  }
}

export interface ApiEmbedderConfig {
  /** An OpenAI-compatible base URL (`…/v1`); the path `/embeddings` is appended. */
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly model: string;
  readonly dimensions: number;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
  /**
   * How many times a 429, or a 503 that says the model is still loading (a local server's cold start), is retried
   * (default 5), waiting Retry-After, else 1 s, 2 s, 4 s ... (each at most `maxBackoffMs`).
   */
  readonly maxRetries?: number;
  readonly maxBackoffMs?: number;
  /** A wait that honours the signal (the verifier's clock); default real time. */
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /**
   * Hears the tokens each successful request was billed (the API's `usage.prompt_tokens`, else `total_tokens`), or
   * null when it said nothing: the host prices and ledgers the call (knowledge's governed embedder, A5.40).
   */
  readonly onUsage?: (usage: { readonly inputTokens: number | null; readonly texts: number }) => void;
}

/** The API embedder path, behind a key: an empty key refuses to construct (a missing key is a refusal, not a guess). */
/** An embeddings API that answered an HTTP error: `status` lets a host tell a refused account from a hiccup. */
export class EmbeddingHttpError extends Error {
  readonly status: number;
  /** What the server said (its message, cut), so a log says why and not only the status. */
  readonly detail: string;
  constructor(status: number, detail = '') {
    super(`embedding request failed: ${String(status)}${detail === '' ? '' : `: ${detail}`}`);
    this.name = 'EmbeddingHttpError';
    this.status = status;
    this.detail = detail;
  }
}

/** A refusal's message for the log: the `error.message` of a JSON body, else its first words. */
async function refusalDetail(response: Response): Promise<string> {
  const text = await response
    .clone()
    .text()
    .catch(() => '');
  try {
    const message = (JSON.parse(text) as { readonly error?: { readonly message?: unknown } }).error?.message;
    if (typeof message === 'string') return message.slice(0, 300);
  } catch {
    // not JSON
  }
  return text.replace(/\s+/g, ' ').trim().slice(0, 300);
}

/** One embed request at a time per account (base URL + key): a re-index never floods a shared key. */
const accountQueues = new Map<string, Promise<unknown>>();
async function oneAtATime<T>(account: string, run: () => Promise<T>): Promise<T> {
  const before = accountQueues.get(account) ?? Promise.resolve();
  const mine = before.then(run, run);
  const tail = mine.then(
    () => undefined,
    () => undefined,
  );
  accountQueues.set(account, tail);
  void tail.then(() => {
    if (accountQueues.get(account) === tail) accountQueues.delete(account);
  });
  return mine;
}

/** A Retry-After header (seconds or an HTTP date) in ms, or null. */
export function retryAfterMs(value: string | null, now = Date.now()): number | null {
  if (value === null) return null;
  const seconds = Number(value);
  if (value.trim() !== '' && Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

/** What an aborted wait rejects with: the signal's own reason when it is an Error. */
const abortReason = (signal: AbortSignal): Error =>
  signal.reason instanceof Error ? signal.reason : new Error('the wait was aborted');

const realSleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(abortReason(signal));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(abortReason(signal));
      },
      { once: true },
    );
  });

/**
 * A 503 that says the model is loading: `model_loading` in its body (llama.cpp's router, buildbox's gateway) or a
 * Retry-After header. Any other 503 (a model that cannot start) is not waited for. Reads a clone: the answer stays
 * readable.
 */
async function modelLoading(response: Response): Promise<boolean> {
  if (response.status !== 503) return false;
  if (response.headers.get('retry-after') !== null) return true;
  const text = await response
    .clone()
    .text()
    .catch(() => '');
  return /model[_ ]loading|"loading"/i.test(text.slice(0, 2_000));
}

/** A Matryoshka vector cut to its first `size` values and scaled back to unit length (a zero vector stays zero). */
export function shortened(vector: readonly number[], size: number): number[] {
  const head = vector.slice(0, size);
  const norm = Math.hypot(...head);
  return norm === 0 ? head : head.map((value) => value / norm);
}

export class ApiEmbedder implements EmbedderPort {
  readonly model: string;
  readonly dimensions: number;
  private readonly config: ApiEmbedderConfig;

  constructor(config: ApiEmbedderConfig) {
    this.config = config;
    if (config.apiKey.trim().length === 0) throw new Error('ApiEmbedder needs an API key');
    this.model = config.model;
    this.dimensions = config.dimensions;
  }

  embed(texts: readonly string[], signal?: AbortSignal): Promise<readonly (readonly number[])[]> {
    return oneAtATime(`${this.config.baseUrl}\u0000${this.config.apiKey}`, () => this.embedNow(texts, signal));
  }

  private async embedNow(texts: readonly string[], signal?: AbortSignal): Promise<readonly (readonly number[])[]> {
    const doFetch = this.config.fetch ?? fetch;
    // An input longer than the model takes is cut to fit, once the server has said its limit (./embed-fit.ts).
    const fitKey = `${this.config.baseUrl}\u0000${this.config.model}`;
    const fitted = (chars: number | null): readonly string[] =>
      chars === null ? texts : texts.map((text) => fitText(text, chars));
    let input = fitted(learnedChars(fitKey));
    const post = (withDimensions: boolean) => {
      const timeout = AbortSignal.timeout(this.config.timeoutMs ?? 15_000);
      return doFetch(`${this.config.baseUrl.replace(/\/$/, '')}/embeddings`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.config.apiKey}` },
        // `dimensions` asks the model for vectors of the size the store keeps (text-embedding-3-*, Qwen3 and other
        // Matryoshka models shorten their output; without it they answer their full size and every vector is refused).
        body: JSON.stringify({
          model: this.config.model,
          input,
          ...(withDimensions ? { dimensions: this.dimensions } : {}),
        }),
        signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
      });
    };
    const maxRetries = this.config.maxRetries ?? 5;
    const cap = this.config.maxBackoffMs ?? 60_000;
    const sleep = this.config.sleep ?? realSleep;
    let withDimensions = true;
    let response = await post(withDimensions);
    // An input too long for the model (400, the server saying its limit): cut to fit, and ask again, a few times.
    for (let refusals = 0; response.status === 400 && refusals < 4; refusals += 1) {
      const refusal = contextLimitOf(
        await response
          .clone()
          .text()
          .catch(() => ''),
      );
      if (refusal === null) break;
      learnChars(fitKey, charsAfter(refusal, Math.max(1, ...input.map((text) => text.length))));
      input = fitted(learnedChars(fitKey));
      response = await post(withDimensions);
    }
    // A model with a fixed size refuses the field (400): asked again without it, it may already answer that size.
    if (
      response.status === 400 &&
      contextLimitOf(
        await response
          .clone()
          .text()
          .catch(() => ''),
      ) === null
    ) {
      withDimensions = false;
      response = await post(withDimensions);
    }
    // A busy shared key (429), or a local server still loading its model (503 model_loading, about 6.5 s cold on
    // buildbox's gateway): wait what the server says (else 1 s, 2 s, 4 s ...), then ask again.
    for (
      let attempt = 0;
      (response.status === 429 || (await modelLoading(response))) && attempt < maxRetries;
      attempt += 1
    ) {
      const wait = Math.min(cap, retryAfterMs(response.headers.get('retry-after')) ?? 1000 * 2 ** attempt);
      await sleep(wait, signal);
      response = await post(withDimensions);
    }
    if (!response.ok) throw new EmbeddingHttpError(response.status, await refusalDetail(response));
    const body = (await response.json()) as {
      data?: { index?: number; embedding?: number[] }[];
      usage?: { prompt_tokens?: unknown; total_tokens?: unknown };
    };
    const data = [...(body.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    if (data.length !== texts.length) throw new Error('embedding response has the wrong number of vectors');
    const vectors = data.map((d) => {
      const e = d.embedding;
      // A server that ignores `dimensions` (llama.cpp's, behind the GPU fleet) answers the model's full size: a
      // Matryoshka model's shorter vector is its first values, normalised again, which is what the vendors send.
      if (withDimensions && e !== undefined && e.length > this.dimensions) return shortened(e, this.dimensions);
      if (e?.length !== this.dimensions) throw new Error('embedding has the wrong dimensions');
      return e;
    });
    const billed = body.usage?.prompt_tokens ?? body.usage?.total_tokens;
    this.config.onUsage?.({
      inputTokens: typeof billed === 'number' && Number.isFinite(billed) && billed >= 0 ? Math.round(billed) : null,
      texts: texts.length,
    });
    return vectors;
  }
}

/** The choice: the API embedder when a key is configured, else the local one (CPU), else none (full-text only). */
export function chooseEmbedder(options: {
  readonly api?: ApiEmbedderConfig | null;
  readonly local?: EmbedderPort | null;
}): EmbedderPort | null {
  if (options.api !== undefined && options.api !== null && options.api.apiKey.trim().length > 0)
    return new ApiEmbedder(options.api);
  return options.local ?? null;
}

/** The `embed` job: stores one memory's vector (and the model that made it). A down embedder rejects, so the job retries. */
export async function runEmbedJob(deps: EngineDeps, memoryId: string): Promise<'embedded' | 'skipped'> {
  const embedder = deps.host.embedder;
  if (embedder === null) return 'skipped';
  const memory = await deps.host.storage.get(memoryId, await deps.host.visibility.filterFor(deps.system));
  if (memory === null || memory.status === 'forgotten' || memory.status === 'superseded') return 'skipped';
  const [vector] = await embedder.embed([embeddingText(memory)]);
  if (vector === undefined) throw new Error('the embedder returned no vector');
  await deps.host.storage.setEmbedding(memoryId, vector, embedder.model);
  return 'embedded';
}
