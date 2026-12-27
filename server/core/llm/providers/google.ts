/**
 * Google's Gemini API, streaming (`:streamGenerateContent?alt=sse`): text parts (thought summaries carry
 * `thought: true`), function calls, usage metadata. GOOGLE_API_KEY (sent as `x-goog-api-key`, never in the URL);
 * GOOGLE_BASE_URL for a proxy.
 */
import {
  httpFailure,
  ProviderError,
  providerFetch,
  toolTrafficText,
  type ModelEvent,
  type ModelProvider,
} from '../types.ts';
import { jsonOf, readSse } from '../wire.ts';

export interface GoogleOptions {
  readonly id: string;
  readonly baseUrl: string;
  readonly apiKey: string;
}

const REASONS: Readonly<Record<string, Extract<ModelEvent, { type: 'done' }>['reason']>> = {
  STOP: 'stop',
  MAX_TOKENS: 'length',
  SAFETY: 'filtered',
  RECITATION: 'filtered',
  PROHIBITED_CONTENT: 'filtered',
  BLOCKLIST: 'filtered',
};

interface Chunk {
  readonly candidates?: readonly {
    readonly content?: {
      readonly parts?: readonly {
        readonly text?: string;
        readonly thought?: boolean;
        readonly functionCall?: { readonly id?: string; readonly name?: string; readonly args?: unknown };
      }[];
    };
    readonly finishReason?: string;
  }[];
  readonly usageMetadata?: {
    readonly promptTokenCount?: number;
    readonly candidatesTokenCount?: number;
    readonly thoughtsTokenCount?: number;
  };
  readonly error?: { readonly message?: string; readonly status?: string };
}

export function googleProvider(options: GoogleOptions): ModelProvider {
  const base = options.baseUrl.replace(/\/+$/, '');
  return {
    id: options.id,
    async *stream(request) {
      const url = `${base}/v1beta/models/${encodeURIComponent(request.model)}:streamGenerateContent?alt=sse`;
      const response = await providerFetch(options.id, url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': options.apiKey },
        body: JSON.stringify({
          contents: request.messages.map((message) => ({
            role: message.role === 'assistant' ? 'model' : 'user',
            parts: message.content.map((part) =>
              part.type === 'text'
                ? { text: part.text }
                : part.type === 'image'
                  ? { inlineData: { mimeType: part.mimeType, data: part.data } }
                  : { text: toolTrafficText(part) },
            ),
          })),
          ...(request.system === undefined ? {} : { systemInstruction: { parts: [{ text: request.system }] } }),
          generationConfig: { maxOutputTokens: request.maxOutputTokens },
        }),
        signal: request.signal,
      });
      if (!response.ok || response.body === null) throw await httpFailure(options.id, response);
      let reason: Extract<ModelEvent, { type: 'done' }>['reason'] = 'stop';
      let usage: { inputTokens: number; outputTokens: number } | undefined;
      let calls = 0;
      for await (const message of readSse(response.body)) {
        const chunk = jsonOf(message.data) as Chunk | undefined;
        if (chunk === undefined) continue;
        if (chunk.error !== undefined) {
          throw new ProviderError(
            'unavailable',
            `${options.id}: ${chunk.error.status ?? ''} ${chunk.error.message ?? ''}`,
          );
        }
        const candidate = chunk.candidates?.[0];
        for (const part of candidate?.content?.parts ?? []) {
          if (part.functionCall !== undefined) {
            calls += 1;
            yield {
              type: 'tool_call',
              id: part.functionCall.id ?? `call_${String(calls)}`,
              name: part.functionCall.name ?? '',
              input: JSON.stringify(part.functionCall.args ?? {}),
            };
          } else if (typeof part.text === 'string' && part.text !== '') {
            yield { type: part.thought === true ? 'thinking' : 'text', text: part.text };
          }
        }
        if (candidate?.finishReason !== undefined) reason = REASONS[candidate.finishReason] ?? 'other';
        const metadata = chunk.usageMetadata;
        if (metadata !== undefined) {
          usage = {
            inputTokens: metadata.promptTokenCount ?? 0,
            outputTokens: (metadata.candidatesTokenCount ?? 0) + (metadata.thoughtsTokenCount ?? 0),
          };
        }
      }
      if (usage !== undefined) yield { type: 'usage', ...usage };
      yield { type: 'done', reason: calls > 0 && reason === 'stop' ? 'tool_calls' : reason };
    },
  };
}
