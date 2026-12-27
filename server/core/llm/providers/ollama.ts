/**
 * Ollama's native chat API (`POST /api/chat`, newline-delimited JSON): text, `thinking` (reasoning models), tool
 * calls, and the eval counts as usage. OLLAMA_BASE_URL (default http://127.0.0.1:11434). LM Studio, vLLM and
 * llama.cpp's server speak the OpenAI API instead: provider `local`.
 */
import {
  httpFailure,
  ProviderError,
  providerFetch,
  toolTrafficText,
  type ModelEvent,
  type ModelProvider,
} from '../types.ts';
import { readNdjson } from '../wire.ts';

export interface OllamaOptions {
  readonly id: string;
  readonly baseUrl: string;
}

interface Line {
  readonly message?: {
    readonly content?: string;
    readonly thinking?: string;
    readonly tool_calls?: readonly { readonly function?: { readonly name?: string; readonly arguments?: unknown } }[];
  };
  readonly done?: boolean;
  readonly done_reason?: string;
  readonly prompt_eval_count?: number;
  readonly eval_count?: number;
  readonly error?: string;
}

export function ollamaProvider(options: OllamaOptions): ModelProvider {
  const base = options.baseUrl.replace(/\/+$/, '');
  return {
    id: options.id,
    async *stream(request) {
      const messages: unknown[] = [];
      if (request.system !== undefined) messages.push({ role: 'system', content: request.system });
      for (const message of request.messages) {
        const images = message.content.flatMap((part) => (part.type === 'image' ? [part.data] : []));
        messages.push({
          role: message.role,
          content: message.content
            .flatMap((part) =>
              part.type === 'text'
                ? [part.text]
                : part.type === 'tool_use' || part.type === 'tool_result'
                  ? [toolTrafficText(part)]
                  : [],
            )
            .join('\n\n'),
          ...(images.length === 0 ? {} : { images }),
        });
      }
      const response = await providerFetch(options.id, `${base}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: request.model,
          messages,
          stream: true,
          options: { num_predict: request.maxOutputTokens },
        }),
        signal: request.signal,
      });
      if (!response.ok || response.body === null) throw await httpFailure(options.id, response);
      let reason: Extract<ModelEvent, { type: 'done' }>['reason'] = 'stop';
      let calls = 0;
      for await (const value of readNdjson(response.body)) {
        const line = value as Line;
        if (line.error !== undefined) throw new ProviderError('unavailable', `${options.id}: ${line.error}`);
        const message = line.message;
        if (typeof message?.thinking === 'string' && message.thinking !== '') {
          yield { type: 'thinking', text: message.thinking };
        }
        if (typeof message?.content === 'string' && message.content !== '')
          yield { type: 'text', text: message.content };
        for (const call of message?.tool_calls ?? []) {
          calls += 1;
          yield {
            type: 'tool_call',
            id: `call_${String(calls)}`,
            name: call.function?.name ?? '',
            input: JSON.stringify(call.function?.arguments ?? {}),
          };
        }
        if (line.done === true) {
          if (line.done_reason === 'length') reason = 'length';
          yield { type: 'usage', inputTokens: line.prompt_eval_count ?? 0, outputTokens: line.eval_count ?? 0 };
        }
      }
      yield { type: 'done', reason: calls > 0 ? 'tool_calls' : reason };
    },
  };
}
