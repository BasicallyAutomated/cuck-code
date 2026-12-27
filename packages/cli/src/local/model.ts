/**
 * Local mode's `ModelPort` (A2.2; packages/agent-runtime/src/ports.ts: "the gateway over the local vault's one key"):
 * one vendor, one key, no pools. Anthropic's Messages API, streaming, at `ANTHROPIC_BASE_URL` (default the vendor's
 * own; a compatible gateway or a stand-in works the same). The key comes from the environment and stays in this
 * process's memory: it is never written to a file, a log line or the local database.
 *
 * Tool output reaches the vendor only inside the untrusted envelope, as on the server. Each call writes a local
 * ledger row (account `local`, its model, tokens and context: ./store.ts).
 */
import { untrusted, type ModelEvent, type ModelPort, type ModelRequest } from '@cuckcode/agent-runtime';
import { createSseParser, type SseEvent } from '../../../../src/api/worker/sse.ts';
import type { LocalLedgerRow } from './store.ts';

/** The model a local session uses when the person picked none (the catalogue's coder default). */
export const LOCAL_DEFAULT_MODEL = 'claude-sonnet-5-5';
const API_VERSION = '2023-06-01';
const MAX_OUTPUT_TOKENS = 8192;

export interface LocalModelOptions {
  readonly apiKey: string;
  readonly baseUrl?: string;
  /** The person's pick (`--model`, the `model` setting); `provider/model` ids lose their prefix. */
  readonly model?: string | null;
  readonly fetch?: typeof fetch;
  readonly record?: (row: LocalLedgerRow) => void;
  readonly now?: () => number;
}

type Stop = Extract<ModelEvent, { type: 'done' }>['stopReason'];
const STOPS: Readonly<Record<string, Stop>> = {
  end_turn: 'end_turn',
  stop_sequence: 'end_turn',
  max_tokens: 'max_tokens',
  tool_use: 'tool_use',
  refusal: 'refusal',
};

interface VendorEvent {
  readonly type?: string;
  readonly index?: number;
  readonly message?: { readonly usage?: { readonly input_tokens?: number; readonly output_tokens?: number } };
  readonly content_block?: { readonly type?: string; readonly id?: string; readonly name?: string };
  readonly delta?: {
    readonly type?: string;
    readonly text?: string;
    readonly thinking?: string;
    readonly partial_json?: string;
    readonly stop_reason?: string | null;
  };
  readonly usage?: { readonly output_tokens?: number };
  readonly error?: { readonly message?: string };
}

/** The request as the vendor reads it (exported for the tests). */
export function vendorBody(request: ModelRequest, model: string): Record<string, unknown> {
  return {
    model,
    max_tokens: MAX_OUTPUT_TOKENS,
    ...(request.system === '' ? {} : { system: request.system }),
    messages: request.messages.map((message) => ({
      role: message.role,
      content: message.content.map((part) => {
        switch (part.type) {
          case 'text':
            return { type: 'text', text: part.text };
          case 'image':
            return { type: 'image', source: { type: 'base64', media_type: part.mediaType, data: part.data } };
          case 'tool_use':
            return { type: 'tool_use', id: part.id, name: part.name, input: part.input ?? {} };
          case 'tool_result':
            return {
              type: 'tool_result',
              tool_use_id: part.toolUseId,
              content: untrusted('tool', part.content),
              is_error: part.isError,
            };
        }
      }),
    })),
    ...(request.tools.length === 0
      ? {}
      : {
          tools: request.tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            input_schema: tool.inputSchema,
          })),
        }),
    stream: true,
  };
}

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text === '' ? '{}' : text) as unknown;
  } catch {
    return { _unparsed: text };
  }
};

export function localModelPort(options: LocalModelOptions): ModelPort {
  const base = (options.baseUrl ?? 'https://api.anthropic.com').replace(/\/+$/, '');
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  return {
    async *stream(request) {
      const model = (request.modelId ?? options.model ?? LOCAL_DEFAULT_MODEL).replace(/^[a-z]+\//, '');
      const response = await doFetch(`${base}/v1/messages`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'text/event-stream',
          'x-api-key': options.apiKey,
          'anthropic-version': API_VERSION,
        },
        body: JSON.stringify(vendorBody(request, model)),
        signal: request.signal,
      });
      if (!response.ok || response.body === null) {
        // The vendor's own words, never the request (which carries the key in a header, not the body).
        const detail = (await response.text().catch(() => '')).slice(0, 300);
        throw new Error(`the model answered ${String(response.status)}${detail === '' ? '' : `: ${detail}`}`);
      }
      const tools = new Map<number, { id: string; name: string; json: string }>();
      let inputTokens = 0;
      let outputTokens = 0;
      let stop: Stop = 'end_turn';
      const ready: SseEvent[] = [];
      const parser = createSseParser((event) => ready.push(event));
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) parser.push(decoder.decode());
          else parser.push(decoder.decode(value, { stream: true }));
          if (done) parser.end();
          for (const message of ready.splice(0)) {
            const event = parse(message.data) as VendorEvent;
            if (event.type === 'message_start') {
              inputTokens = event.message?.usage?.input_tokens ?? 0;
              outputTokens = event.message?.usage?.output_tokens ?? 0;
            } else if (event.type === 'content_block_start' && event.content_block?.type === 'tool_use') {
              tools.set(event.index ?? 0, {
                id: event.content_block.id ?? '',
                name: event.content_block.name ?? '',
                json: '',
              });
            } else if (event.type === 'content_block_delta') {
              const delta = event.delta;
              if (delta?.type === 'text_delta' && (delta.text ?? '') !== '')
                yield { type: 'text.delta', text: delta.text ?? '' };
              else if (delta?.type === 'thinking_delta' && (delta.thinking ?? '') !== '')
                yield { type: 'thinking.delta', text: delta.thinking ?? '' };
              else if (delta?.type === 'input_json_delta') {
                const tool = tools.get(event.index ?? 0);
                if (tool !== undefined) tool.json += delta.partial_json ?? '';
              }
            } else if (event.type === 'content_block_stop') {
              const tool = tools.get(event.index ?? 0);
              if (tool !== undefined) {
                tools.delete(event.index ?? 0);
                yield { type: 'tool_use', id: tool.id, name: tool.name, input: parse(tool.json) };
              }
            } else if (event.type === 'message_delta') {
              if (event.usage?.output_tokens !== undefined) outputTokens = event.usage.output_tokens;
              if (typeof event.delta?.stop_reason === 'string') stop = STOPS[event.delta.stop_reason] ?? 'end_turn';
            } else if (event.type === 'error') {
              throw new Error(`the model failed: ${event.error?.message ?? 'unknown error'}`);
            }
          }
          if (done) break;
        }
      } finally {
        reader.releaseLock();
      }
      if (request.signal.aborted) stop = 'cancelled';
      options.record?.({ at: now(), model, inputTokens, outputTokens, context: request.ledger });
      yield {
        type: 'done',
        stopReason: stop,
        modelId: model,
        tier: null,
        usage: { inputTokens, outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0 },
        hops: [],
      };
    },
  };
}
