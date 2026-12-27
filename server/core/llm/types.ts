/**
 * The model provider layer's vocabulary: what a reply is asked with (ModelRequest) and what comes back (a stream of
 * ModelEvents). Every adapter (./providers/*) speaks it, so chat, agents and later the 6W gateway (routes per task,
 * fallback chains, data boundaries) never see a vendor's wire format.
 */
import { scrubShapes } from '../secrets/redact.ts';

/** A picture sent to the model (vision); other files reach it as text (their name, or extracted text). */
export interface ModelImage {
  readonly type: 'image';
  readonly mimeType: string;
  /** Base64, no data: prefix. */
  readonly data: string;
}

/** A tool call the assistant made earlier in the conversation (agent turns, A2.2). `input` is its JSON value. */
export interface ModelToolUse {
  readonly type: 'tool_use';
  readonly id: string;
  readonly name: string;
  readonly input: unknown;
}

/** What a tool answered, sent back in the next user message. Untrusted text: the caller wraps it before here. */
export interface ModelToolResult {
  readonly type: 'tool_result';
  readonly toolUseId: string;
  readonly content: string;
  readonly isError: boolean;
}

export type ModelContent =
  { readonly type: 'text'; readonly text: string } | ModelImage | ModelToolUse | ModelToolResult;

/** A tool the model may call (agent turns): its name, its whole description and its input's JSON Schema. */
export interface ModelToolDef {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Readonly<Record<string, unknown>>;
}

export interface ModelMessage {
  readonly role: 'user' | 'assistant';
  readonly content: readonly ModelContent[];
}

export interface ModelRequest {
  /** The provider's own model name (`claude-sonnet-4-5`, `llama3.2`). */
  readonly model: string;
  /** Instructions (system prompt), when any. */
  readonly system?: string;
  /** The conversation, oldest first, ending with the user's turn. */
  readonly messages: readonly ModelMessage[];
  readonly maxOutputTokens: number;
  /** Tools the model may call (agent turns). A provider without tool calling renders tool traffic as text. */
  readonly tools?: readonly ModelToolDef[];
  /**
   * The call must call this tool (the agent loop's loop breaker holds one step to it). A provider sends only that tool
   * and, where its vendor allows, forces the call (./providers/openai.ts: `tool_choice: "required"`); Anthropic's
   * current models refuse a forced tool choice (400), so ./providers/anthropic.ts offers the tool alone.
   */
  readonly toolChoice?: string;
  /** How hard the model should think. A provider that has no such setting ignores it (the field is a request). */
  readonly effort?: 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  /**
   * The call's role at the app (`coder`, `reviewer`, `summariser`, `fast`, …). A server of the person's own keeps a
   * helper's calls on a cache slot of their own (./providers/openai.ts › `x-cuck-role`), so they never evict the
   * agent's prompt cache; a vendor's API ignores it.
   */
  readonly role?: string;
  readonly signal: AbortSignal;
}

/** Tool traffic as plain text, for a provider (or a fake) with no tool calling of its own. */
export function toolTrafficText(part: ModelToolUse | ModelToolResult): string {
  return part.type === 'tool_use'
    ? `[tool call ${part.name} ${JSON.stringify(part.input ?? null)}]`
    : `[tool result${part.isError ? ' (error)' : ''}: ${part.content}]`;
}

/**
 * What a provider streams. Text and thinking arrive as deltas; a tool call whole (once its arguments are complete);
 * `usage` once (at the end, usually); `done` last, unless the stream throws.
 */
export type ModelEvent =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'thinking'; readonly text: string }
  | { readonly type: 'tool_call'; readonly id: string; readonly name: string; readonly input: string }
  /**
   * A tool call still being written: its arguments so far (raw JSON text, cut anywhere), sent as they grow. Only what a
   * watcher shows ("Writing src/app.ts…" while a long write streams); the `tool_call` above is the call. Optional.
   */
  | {
      readonly type: 'tool_call.delta';
      readonly index: number;
      readonly id: string;
      readonly name: string;
      readonly args: string;
    }
  | {
      readonly type: 'usage';
      /** Input read fresh; what came from or went into the prompt cache is counted apart, below. */
      readonly inputTokens: number;
      readonly outputTokens: number;
      readonly cacheReadTokens?: number;
      readonly cacheWriteTokens?: number;
    }
  /**
   * The call is WAITING, not failing: a model server of the person's own is starting its model (`model-starting`) or
   * finishing another model's answer before it switches (`model-busy`); providers/openai.ts `coldStart`. Said once per
   * wait, before any answer; not an answer itself (the billing router does not count it as "streamed"). The GPU fleet
   * says where it loads the model (`detail`: "qwen4-35b-a3b on node7 (RTX 5090)"), again when that changes, and
   * `model-ready` once it is loaded (the wait is over; the model reads the prompt next).
   */
  | {
      readonly type: 'status';
      readonly status: 'model-starting' | 'model-busy' | 'model-ready';
      readonly detail?: string;
    }
  | { readonly type: 'done'; readonly reason: 'stop' | 'length' | 'tool_calls' | 'filtered' | 'other' };

/** A provider adapter: one vendor API (or one family of compatible ones). */
export interface ModelProvider {
  /** The provider id in LLM_MODELS (`anthropic`). */
  readonly id: string;
  /** Streams one reply. Throws ProviderError before or during the stream; honours `request.signal`. */
  stream(request: ModelRequest): AsyncIterable<ModelEvent>;
}

/** Why a provider call failed, in the contract's terms (the chat module turns it into an ApiErrorBody). */
export type ProviderFailure = 'unavailable' | 'rate_limited' | 'timeout' | 'refused' | 'bad_request' | 'server';

/** What a failed call showed, for the router's "is this account spent?" decision. Scrubbed; no body, no key. */
export interface FailureEvidence {
  readonly status?: number;
  /** Lower-cased names; only `retry-after` and the vendors' rate-limit reset headers are kept. */
  readonly headers?: Readonly<Record<string, string>>;
  readonly message?: string;
}

export class ProviderError extends Error {
  readonly failure: ProviderFailure;
  readonly evidence: FailureEvidence;
  /** Worth trying the next model in the chain (outages, limits, timeouts; not a request the model refused). */
  readonly retryable: boolean;

  constructor(
    failure: ProviderFailure,
    message: string,
    options: { readonly cause?: unknown; readonly evidence?: FailureEvidence } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'ProviderError';
    this.failure = failure;
    this.evidence = options.evidence ?? {};
    this.retryable =
      failure === 'unavailable' || failure === 'rate_limited' || failure === 'timeout' || failure === 'server';
  }
}

/** The ProviderError for a non-2xx answer (the body's text is kept short: it may echo the request). */
export async function httpFailure(provider: string, response: Response): Promise<ProviderError> {
  // A vendor's error body can echo the request, key included: it is scrubbed before it can reach a log or a message.
  const text = scrubShapes((await response.text().catch(() => '')).slice(0, 300));
  const status = response.status;
  const failure: ProviderFailure =
    status === 429
      ? 'rate_limited'
      : status === 401 || status === 403
        ? 'refused'
        : status === 408 || status === 504
          ? 'timeout'
          : status >= 500 || status === 529
            ? 'unavailable'
            : 'bad_request';
  const headers: Record<string, string> = {};
  response.headers.forEach((value, name) => {
    const key = name.toLowerCase();
    if (key === 'retry-after' || /ratelimit.*reset$/.test(key)) headers[key] = value;
  });
  return new ProviderError(failure, `${provider}: HTTP ${String(status)} ${text}`, {
    evidence: { status, headers, message: text },
  });
}

/** Wraps fetch: network failures become `unavailable`, an abort stays an AbortError. */
export async function providerFetch(provider: string, url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (error) {
    if (init.signal?.aborted === true) throw error;
    throw new ProviderError(
      'unavailable',
      scrubShapes(`${provider}: ${error instanceof Error ? error.message : String(error)}`),
      {
        cause: error,
      },
    );
  }
}
