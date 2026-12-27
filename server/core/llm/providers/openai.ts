/**
 * OpenAI's Chat Completions streaming API, and every server that speaks it: vLLM, LM Studio, llama.cpp's server,
 * LocalAI, Together, Groq, OpenRouter… (provider `openai` with OPENAI_*, provider `local` with
 * OPENAI_COMPATIBLE_*). Reasoning text arrives as `reasoning_content` (vLLM, DeepSeek) or `reasoning` (OpenRouter).
 */
import { randomUUID } from 'node:crypto';
import type { VendorKind } from '@cuckcode/model-routing';
import {
  httpFailure,
  ProviderError,
  providerFetch,
  type ModelEvent,
  type ModelProvider,
  type ModelRequest,
} from '../types.ts';
import { openAiEffortFields } from '../effort.ts';
import { jsonOf, readSse } from '../wire.ts';

export interface OpenAiOptions {
  readonly id: string;
  readonly baseUrl: string;
  readonly apiKey?: string;
  /** The vendor kind this provider is served as, which picks the effort knob (default: by `id`). */
  readonly vendor?: VendorKind;
  /** OpenAI itself wants `max_completion_tokens`; compatible servers still read `max_tokens`. */
  readonly tokenField: 'max_completion_tokens' | 'max_tokens';
  /**
   * A server of the person's own that may be STARTING its model when a call arrives (llama.cpp's own 503 "Loading
   * model", or the buildbox gateway's 503 `model_loading` / `model_busy`, docs/backend/README.md § Models). Set, the call asks
   * not to be held (`x-local-model-wait: 0`), says `status` once, and asks again after the server's Retry-After until
   * `waitMs` (default LOCAL_MODEL_START_MS) has passed: a cold start is a wait, never a failure. Unset: a 503 fails.
   */
  readonly coldStart?: { readonly waitMs?: number };
  /**
   * Fireworks' prompt cache is shared across its customers' requests unless a request names an isolation key, and a
   * request answered from it was measured returning OTHER requests' text (AutoHUB V1.165.0, 2026-11-22: 2 of 2 wrong
   * answers from the cache; correct 3 of 3 uncached). Set, every call sends a NEW random
   * `prompt_cache_isolation_key`, so the vendor never answers from a cache (owner: no Fireworks caching at all; full
   * input price).
   */
  readonly promptCacheIsolation?: boolean;
}

/** How long a call waits for a local model to load before it fails (a load is ~15–60 s, plus another's answer). */
export const LOCAL_MODEL_START_MS = 240_000;

/**
 * How long a call may stay in the GPU fleet's loading lines before it fails (a load takes ~1 min from the cache, up to
 * ~7 min for a first copy). While the lines arrive (every 2 s) the stream is not idle, whatever any first-word timeout.
 */
export const FLEET_LOAD_MAX_MS = 15 * 60_000;

/**
 * The GPU fleet gateway's cold-start comment lines, sent before the answer on a streamed call:
 * `: fleet: loading <model> on <node> (<gpu>) <n>s` (`on pending (no GPU yet)` before it is placed), then
 * `: fleet: replica <jobId>` once the model is loaded. Any other comment: null.
 */
export function fleetLine(
  comment: string,
): { readonly kind: 'loading'; readonly detail: string } | { readonly kind: 'ready' } | null {
  if (/^fleet: replica\b/.test(comment)) return { kind: 'ready' };
  const loading = /^fleet: loading (\S+)(?: on (.*?))?(?: \d+s)?$/.exec(comment);
  if (loading === null) return null;
  const [, model = '', where] = loading;
  return {
    kind: 'loading',
    detail: where === undefined || where.startsWith('pending') ? model : `${model} on ${where}`,
  };
}

/** Why a 503 from a server of the person's own is a wait: it is loading a model, or answering with the other one. */
function waitingFor(status: number, body: string): 'model-starting' | 'model-busy' | null {
  if (status !== 503) return null;
  const error = (jsonOf(body) as { error?: { type?: unknown; message?: unknown } } | undefined)?.error;
  if (error?.type === 'model_busy') return 'model-busy';
  if (error?.type === 'model_loading' || error?.message === 'Loading model') return 'model-starting';
  return null;
}

/** Seconds from Retry-After (a number), kept to 1–30; 5 when absent. */
function retryAfterMs(response: Response): number {
  const seconds = Number(response.headers.get('retry-after'));
  return (Number.isFinite(seconds) && seconds > 0 ? Math.min(30, Math.max(1, seconds)) : 5) * 1000;
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason as Error);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason as Error);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

interface ChunkChoice {
  readonly delta?: {
    readonly content?: string | null;
    readonly reasoning_content?: string | null;
    readonly reasoning?: string | null;
    readonly tool_calls?: readonly {
      readonly index?: number;
      readonly id?: string;
      readonly function?: { readonly name?: string; readonly arguments?: string };
    }[];
  };
  readonly finish_reason?: string | null;
}

interface Chunk {
  readonly choices?: readonly ChunkChoice[];
  readonly usage?: {
    readonly prompt_tokens?: number;
    readonly completion_tokens?: number;
    /** The cached part of `prompt_tokens` (OpenAI and Fireworks both say it here). */
    readonly prompt_tokens_details?: { readonly cached_tokens?: number } | null;
  } | null;
  readonly error?: { readonly message?: string };
}

const REASONS: Readonly<Record<string, Extract<ModelEvent, { type: 'done' }>['reason']>> = {
  stop: 'stop',
  length: 'length',
  tool_calls: 'tool_calls',
  function_call: 'tool_calls',
  content_filter: 'filtered',
};

function toWire(request: ModelRequest) {
  const messages: unknown[] = [];
  if (request.system !== undefined) messages.push({ role: 'system', content: request.system });
  for (const message of request.messages) {
    // Tool results are their own `tool` messages, in the order the calls were made.
    for (const part of message.content) {
      if (part.type === 'tool_result')
        messages.push({ role: 'tool', tool_call_id: part.toolUseId, content: part.content });
    }
    const content = message.content.filter((part) => part.type !== 'tool_result');
    const calls = content.flatMap((part) =>
      part.type === 'tool_use'
        ? [
            {
              id: part.id,
              type: 'function',
              function: { name: part.name, arguments: JSON.stringify(part.input ?? {}) },
            },
          ]
        : [],
    );
    const images = content.filter((part) => part.type === 'image');
    const text = content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n\n');
    if (content.length === 0) continue;
    if (message.role === 'assistant') {
      messages.push({
        role: 'assistant',
        content: text === '' ? null : text,
        ...(calls.length > 0 ? { tool_calls: calls } : {}),
      });
      continue;
    }
    if (images.length === 0) {
      messages.push({ role: message.role, content: text });
      continue;
    }
    messages.push({
      role: message.role,
      content: content.flatMap((part): readonly Readonly<Record<string, unknown>>[] =>
        part.type === 'text'
          ? [{ type: 'text', text: part.text }]
          : part.type === 'image'
            ? [{ type: 'image_url', image_url: { url: `data:${part.mimeType};base64,${part.data}` } }]
            : [],
      ),
    });
  }
  return messages;
}

function toolsOf(request: ModelRequest) {
  // A held call (`toolChoice`): that tool alone, and the call must make one (`required` is what llama.cpp, vLLM and
  // the vendors all read; with one tool offered it is that tool).
  const tools =
    request.toolChoice === undefined
      ? request.tools
      : request.tools?.filter((tool) => tool.name === request.toolChoice);
  return tools === undefined || tools.length === 0
    ? {}
    : {
        tools: tools.map((tool) => ({
          type: 'function',
          function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
        })),
        ...(request.toolChoice === undefined ? {} : { tool_choice: 'required' }),
      };
}

const VENDOR_BY_ID: Readonly<Record<string, VendorKind>> = {
  openai: 'openai-compatible',
  fireworks: 'fireworks',
  local: 'local',
};

function vendorOf(options: OpenAiOptions): VendorKind {
  // A server of the person's own (it may be cold-starting a model) is `local` whatever its provider id.
  return options.vendor ?? (options.coldStart === undefined ? (VENDOR_BY_ID[options.id] ?? 'local') : 'local');
}

/** Fireworks by id, or any OpenAI-compatible account pointed at Fireworks' host, never answers from the shared cache. */
export function isolatesPromptCache(options: Pick<OpenAiOptions, 'promptCacheIsolation'>, base: string): boolean {
  if (options.promptCacheIsolation === true) return true;
  try {
    return new URL(base).hostname.toLowerCase().endsWith('fireworks.ai');
  } catch {
    return false;
  }
}

/** The local gateway's word for a helper's role (its utility roles: reviewer, router, supervisor, summary, utility). */
export function gatewayRole(role: string): string {
  if (role === 'reviewer') return 'reviewer';
  if (role === 'summariser') return 'summary';
  if (role === 'fast') return 'supervisor';
  return 'utility';
}

export function openAiProvider(options: OpenAiOptions): ModelProvider {
  const base = options.baseUrl.replace(/\/+$/, '');
  return {
    id: options.id,
    async *stream(request) {
      const body = JSON.stringify({
        model: request.model,
        messages: toWire(request),
        ...toolsOf(request),
        ...openAiEffortFields(vendorOf(options), request.model, request.effort),
        stream: true,
        stream_options: { include_usage: true },
        [options.tokenField]: request.maxOutputTokens,
        ...(isolatesPromptCache(options, base) ? { prompt_cache_isolation_key: randomUUID() } : {}),
        // A server of the person's own (llama.cpp's server, the buildbox gateway): reuse the KV cache of the prompt's
        // unchanged prefix, so the fixed system prompt and tool list are prefilled once, not on every call (HW §4:
        // a cold first call took 30 s, the same question again 14 s). Servers that do not know the field ignore it.
        ...(options.coldStart === undefined ? {} : { cache_prompt: true }),
      });
      const post = () =>
        providerFetch(options.id, `${base}/chat/completions`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'text/event-stream',
            ...(options.apiKey === undefined ? {} : { authorization: `Bearer ${options.apiKey}` }),
            ...(options.coldStart === undefined ? {} : { 'x-local-model-wait': '0' }),
            // A helper on a server of the person's own goes on its own cache slot (the local gateway's `x-cuck-role`):
            // with every call on one working model (2026-11-27), the reviewer and the summariser would
            // otherwise evict the agent's cached prefix on every call.
            ...(options.coldStart === undefined || request.role === undefined || request.role === 'coder'
              ? {}
              : { 'x-cuck-role': gatewayRole(request.role) }),
          },
          body,
          signal: request.signal,
        });
      let response = await post();
      if (options.coldStart !== undefined) {
        const deadline = Date.now() + (options.coldStart.waitMs ?? LOCAL_MODEL_START_MS);
        let said: string | null = null;
        for (;;) {
          if (response.ok) break;
          const text = await response
            .clone()
            .text()
            .catch(() => '');
          const waiting = waitingFor(response.status, text);
          if (waiting === null) break;
          if (Date.now() >= deadline) {
            await response.body?.cancel().catch(() => undefined);
            throw new ProviderError(
              'unavailable',
              `${options.id}: the local model is still ${waiting === 'model-busy' ? 'busy with another answer' : 'starting'} after ${String(
                Math.round((options.coldStart.waitMs ?? LOCAL_MODEL_START_MS) / 1000),
              )} s`,
              { evidence: { status: 503 } },
            );
          }
          if (said !== waiting) yield { type: 'status', status: waiting };
          said = waiting;
          await response.body?.cancel().catch(() => undefined);
          await pause(Math.min(retryAfterMs(response), Math.max(0, deadline - Date.now())), request.signal);
          response = await post();
        }
      }
      if (!response.ok || response.body === null) throw await httpFailure(options.id, response);
      const calls = new Map<number, { id: string; name: string; args: string }>();
      let reason: Extract<ModelEvent, { type: 'done' }>['reason'] | undefined;
      /** The GPU fleet loading the model: since when, and what it last said (said again only when it changes). */
      let loading: { readonly since: number; detail: string } | null = null;
      for await (const message of readSse(response.body, { comments: true })) {
        if (message.comment === true) {
          const line = fleetLine(message.data);
          if (line?.kind === 'ready' && loading !== null) {
            loading = null;
            yield { type: 'status', status: 'model-ready' };
          } else if (line?.kind === 'loading') {
            loading ??= { since: Date.now(), detail: '' };
            if (Date.now() - loading.since > FLEET_LOAD_MAX_MS)
              throw new ProviderError(
                'timeout',
                `${options.id}: ${request.model} was still loading on the GPU fleet after ${String(FLEET_LOAD_MAX_MS / 60_000)} min`,
              );
            if (line.detail !== loading.detail) {
              loading.detail = line.detail;
              yield { type: 'status', status: 'model-starting', detail: line.detail };
            }
          }
          continue;
        }
        if (message.data === '[DONE]') break;
        const chunk = jsonOf(message.data) as Chunk | undefined;
        if (chunk === undefined) continue;
        if (chunk.error !== undefined) {
          throw new ProviderError('unavailable', `${options.id}: ${chunk.error.message ?? 'stream error'}`);
        }
        for (const choice of chunk.choices ?? []) {
          const delta = choice.delta;
          const thinking = delta?.reasoning_content ?? delta?.reasoning;
          if (typeof thinking === 'string' && thinking !== '') yield { type: 'thinking', text: thinking };
          if (typeof delta?.content === 'string' && delta.content !== '') yield { type: 'text', text: delta.content };
          for (const call of delta?.tool_calls ?? []) {
            const index = call.index ?? 0;
            const current = calls.get(index) ?? { id: '', name: '', args: '' };
            const next = {
              id: call.id ?? current.id,
              name: current.name + (call.function?.name ?? ''),
              args: current.args + (call.function?.arguments ?? ''),
            };
            calls.set(index, next);
            // Said as it grows (a long write streams for a while): the same id the whole call gets below.
            if (next.name !== '')
              yield {
                type: 'tool_call.delta',
                index,
                id: next.id || `call_${String(index)}`,
                name: next.name,
                args: next.args,
              };
          }
          if (typeof choice.finish_reason === 'string') reason = REASONS[choice.finish_reason] ?? 'other';
        }
        const usage = chunk.usage;
        if (usage !== undefined && usage !== null) {
          // `prompt_tokens` counts the cached part too: it is split out, so each part is priced at its own rate.
          const prompt = usage.prompt_tokens ?? 0;
          const cached = Math.min(prompt, Math.max(0, usage.prompt_tokens_details?.cached_tokens ?? 0));
          yield {
            type: 'usage',
            inputTokens: prompt - cached,
            outputTokens: usage.completion_tokens ?? 0,
            ...(cached > 0 ? { cacheReadTokens: cached } : {}),
          };
        }
      }
      for (const [index, call] of [...calls].sort(([a], [b]) => a - b)) {
        yield { type: 'tool_call', id: call.id || `call_${String(index)}`, name: call.name, input: call.args || '{}' };
      }
      yield { type: 'done', reason: reason ?? 'stop' };
    },
  };
}
