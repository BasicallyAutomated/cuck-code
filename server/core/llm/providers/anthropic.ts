/**
 * Anthropic's Messages API, streaming (`stream: true`): text, extended thinking and tool use blocks, usage from
 * `message_start` (input) and `message_delta` (output). ANTHROPIC_API_KEY; ANTHROPIC_BASE_URL for a proxy or a
 * compatible gateway.
 */
import {
  httpFailure,
  ProviderError,
  providerFetch,
  type ModelContent,
  type ModelEvent,
  type ModelProvider,
} from '../types.ts';
import { anthropicEffortFields } from '../effort.ts';
import { jsonOf, readSse } from '../wire.ts';

export /** Anthropic's usage: `input_tokens` is the fresh input only; the cache's reads and writes are their own counts. */
interface AnthropicUsage {
  readonly input_tokens?: number;
  readonly output_tokens?: number;
  readonly cache_read_input_tokens?: number;
  readonly cache_creation_input_tokens?: number;
}

interface AnthropicOptions {
  readonly id: string;
  readonly baseUrl: string;
  readonly apiKey: string;
}

const API_VERSION = '2023-06-01';

const EPHEMERAL = { type: 'ephemeral' } as const;

/**
 * A prefix shorter than this never caches: 512 tokens is the minimum on every current model (Opus 5.5, Sonnet 5.5,
 * Haiku 5.5, Fable 5.1 and 5.2; Anthropic's prompt-caching docs, read 2026-12-09), about 2,048 characters at four a
 * token (the newer tokenizer gives more tokens per character, so this errs long). A marker on a shorter prefix
 * would only spend one of the request's four breakpoints.
 */
export const MIN_CACHEABLE_CHARS = 2048;

interface WireTool {
  readonly name: string;
  readonly description: string;
  readonly input_schema: Readonly<Record<string, unknown>>;
  readonly cache_control?: typeof EPHEMERAL;
}

/**
 * Prompt caching (none of the app's 270 billed Anthropic calls read a cache before this, 2026-12-02): one explicit
 * breakpoint at the end of the stable prefix (the system prompt, or the last tool when there is none; tools render
 * first, so either covers both) when it is long enough to cache, plus automatic caching (a top-level marker the API
 * moves to the conversation's last block, using a second of the four slots) when the next call will extend this one:
 * an agent loop (tools offered) or a conversation past its first message. A one-off call with no tools gets the
 * prefix marker only, so its unique tail is never written to the cache at the write premium (1.25x input).
 * Every marker is the default 5-minute TTL: an agent loop's calls start well inside 5 minutes of each other, and a
 * read refreshes the entry, so the 1-hour TTL's 2x write would buy nothing.
 */
export function cacheFields(
  system: string | undefined,
  tools: readonly WireTool[],
  messageCount: number,
): {
  readonly system?: string | readonly [{ type: 'text'; text: string; cache_control: typeof EPHEMERAL }];
  readonly tools?: readonly WireTool[];
  readonly cache_control?: typeof EPHEMERAL;
} {
  const prefixChars = (system?.length ?? 0) + (tools.length === 0 ? 0 : JSON.stringify(tools).length);
  const marked = prefixChars >= MIN_CACHEABLE_CHARS;
  const last = tools.length - 1;
  return {
    ...(system === undefined
      ? {}
      : { system: marked ? [{ type: 'text', text: system, cache_control: EPHEMERAL }] : system }),
    ...(tools.length === 0
      ? {}
      : {
          tools:
            marked && system === undefined
              ? tools.map((tool, index) => (index === last ? { ...tool, cache_control: EPHEMERAL } : tool))
              : tools,
        }),
    ...(tools.length > 0 || messageCount > 1 ? { cache_control: EPHEMERAL } : {}),
  };
}

const REASONS: Readonly<Record<string, Extract<ModelEvent, { type: 'done' }>['reason']>> = {
  end_turn: 'stop',
  stop_sequence: 'stop',
  max_tokens: 'length',
  tool_use: 'tool_calls',
  refusal: 'filtered',
};

interface StreamEvent {
  readonly type: string;
  readonly index?: number;
  readonly message?: { readonly usage?: AnthropicUsage };
  readonly content_block?: { readonly type: string; readonly id?: string; readonly name?: string };
  readonly delta?: {
    readonly type?: string;
    readonly text?: string;
    readonly thinking?: string;
    readonly partial_json?: string;
    readonly stop_reason?: string | null;
  };
  readonly usage?: AnthropicUsage;
  readonly error?: { readonly type?: string; readonly message?: string };
}

type WireBlock = Readonly<Record<string, unknown>>;

const imageBlock = (part: Extract<ModelContent, { type: 'image' }>): WireBlock => ({
  type: 'image',
  source: { type: 'base64', media_type: part.mimeType, data: part.data },
});

/**
 * One message's blocks on the wire. In a message that answers tool calls, every `tool_result` comes first (the API
 * refuses anything between them with a 400), so an image a tool returned (a screenshot, read_image) goes INSIDE the
 * tool_result it follows, and any text after them all. 2026-12-03: two parallel screenshots sent
 * [result, image, result, image] and both a subagent and its parent died on "bad_request, HTTP 400".
 */
export function anthropicBlocks(content: readonly ModelContent[]): WireBlock[] {
  const answersTools = content.some((part) => part.type === 'tool_result');
  const results: { block: Record<string, unknown>; inner: WireBlock[] }[] = [];
  const rest: WireBlock[] = [];
  for (const part of content) {
    switch (part.type) {
      case 'text':
        rest.push({ type: 'text', text: part.text });
        break;
      case 'image': {
        const owner = answersTools ? results.at(-1) : undefined;
        if (owner === undefined) rest.push(imageBlock(part));
        else owner.inner.push(imageBlock(part));
        break;
      }
      case 'tool_use':
        rest.push({ type: 'tool_use', id: part.id, name: part.name, input: part.input ?? {} });
        break;
      case 'tool_result':
        results.push({
          block: { type: 'tool_result', tool_use_id: part.toolUseId, content: part.content, is_error: part.isError },
          inner: [],
        });
        break;
    }
  }
  const wired = results.map(({ block, inner }) =>
    inner.length === 0 ? block : { ...block, content: [{ type: 'text', text: block['content'] }, ...inner] },
  );
  return [...wired, ...rest];
}

export function anthropicProvider(options: AnthropicOptions): ModelProvider {
  const base = options.baseUrl.replace(/\/+$/, '');
  return {
    id: options.id,
    async *stream(request) {
      const response = await providerFetch(options.id, `${base}/v1/messages`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'text/event-stream',
          'x-api-key': options.apiKey,
          'anthropic-version': API_VERSION,
        },
        body: JSON.stringify({
          model: request.model,
          max_tokens: request.maxOutputTokens,
          messages: request.messages.map((message) => ({
            role: message.role,
            content: anthropicBlocks(message.content),
          })),
          // A held call (`toolChoice`) offers that tool alone: a forced `tool_choice` is refused (400) by the current
          // models (Opus 5.5, Sonnet 5.5, Fable 5.1) and conflicts with thinking, so it is never sent.
          ...cacheFields(
            request.system,
            (request.tools ?? [])
              .filter((tool) => request.toolChoice === undefined || tool.name === request.toolChoice)
              .map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.inputSchema })),
            request.messages.length,
          ),
          ...anthropicEffortFields(request.model, request.effort),
          stream: true,
        }),
        signal: request.signal,
      });
      if (!response.ok || response.body === null) throw await httpFailure(options.id, response);
      const tools = new Map<number, { id: string; name: string; json: string }>();
      let inputTokens = 0;
      let outputTokens = 0;
      let cacheReadTokens = 0;
      let cacheWriteTokens = 0;
      let reason: Extract<ModelEvent, { type: 'done' }>['reason'] = 'stop';
      for await (const message of readSse(response.body)) {
        const event = jsonOf(message.data) as StreamEvent | undefined;
        if (event === undefined) continue;
        switch (event.type) {
          case 'message_start':
            inputTokens = event.message?.usage?.input_tokens ?? 0;
            outputTokens = event.message?.usage?.output_tokens ?? 0;
            cacheReadTokens = event.message?.usage?.cache_read_input_tokens ?? 0;
            cacheWriteTokens = event.message?.usage?.cache_creation_input_tokens ?? 0;
            break;
          case 'content_block_start':
            if (event.content_block?.type === 'tool_use') {
              const tool = { id: event.content_block.id ?? '', name: event.content_block.name ?? '', json: '' };
              tools.set(event.index ?? 0, tool);
              if (tool.name !== '')
                yield { type: 'tool_call.delta', index: event.index ?? 0, id: tool.id, name: tool.name, args: '' };
            }
            break;
          case 'content_block_delta': {
            const delta = event.delta;
            if (delta?.type === 'text_delta' && delta.text !== undefined && delta.text !== '') {
              yield { type: 'text', text: delta.text };
            } else if (delta?.type === 'thinking_delta' && delta.thinking !== undefined && delta.thinking !== '') {
              yield { type: 'thinking', text: delta.thinking };
            } else if (delta?.type === 'input_json_delta') {
              const tool = tools.get(event.index ?? 0);
              if (tool !== undefined) {
                tool.json += delta.partial_json ?? '';
                // Said as it grows: a long write streams its arguments for a while.
                yield {
                  type: 'tool_call.delta',
                  index: event.index ?? 0,
                  id: tool.id,
                  name: tool.name,
                  args: tool.json,
                };
              }
            }
            break;
          }
          case 'content_block_stop': {
            const tool = tools.get(event.index ?? 0);
            if (tool !== undefined) {
              tools.delete(event.index ?? 0);
              yield { type: 'tool_call', id: tool.id, name: tool.name, input: tool.json || '{}' };
            }
            break;
          }
          case 'message_delta':
            if (event.usage?.output_tokens !== undefined) outputTokens = event.usage.output_tokens;
            if (event.usage?.input_tokens !== undefined) inputTokens = event.usage.input_tokens;
            if (event.usage?.cache_read_input_tokens !== undefined)
              cacheReadTokens = event.usage.cache_read_input_tokens;
            if (event.usage?.cache_creation_input_tokens !== undefined)
              cacheWriteTokens = event.usage.cache_creation_input_tokens;
            if (typeof event.delta?.stop_reason === 'string') reason = REASONS[event.delta.stop_reason] ?? 'other';
            break;
          case 'error': {
            const kind = event.error?.type ?? 'api_error';
            const failure =
              kind === 'overloaded_error' ? 'unavailable' : kind === 'rate_limit_error' ? 'rate_limited' : 'server';
            throw new ProviderError(failure, `${options.id}: ${kind} ${event.error?.message ?? ''}`.trim());
          }
          default:
            break;
        }
      }
      yield {
        type: 'usage',
        inputTokens,
        outputTokens,
        ...(cacheReadTokens > 0 ? { cacheReadTokens } : {}),
        ...(cacheWriteTokens > 0 ? { cacheWriteTokens } : {}),
      };
      yield { type: 'done', reason };
    },
  };
}
