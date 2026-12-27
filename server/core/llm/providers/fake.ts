/**
 * The deterministic test model (provider `fake`): no network, same answer every time, so the server's tests and the
 * conformance kit run without a key. `fake/echo` repeats the user's last message word by word (LLM_FAKE_DELAY_MS
 * apart), `fake/think` thinks first, `fake/fail` is always down (fallback tests). A message containing `[fail]`
 * makes any fake model fail before answering, `[error]` fail midway.
 */
import { ProviderError, toolTrafficText, type ModelEvent, type ModelProvider, type ModelRequest } from '../types.ts';

export interface FakeOptions {
  readonly delayMs: number;
}

export const FAKE_MODELS = ['echo', 'think', 'fail'] as const;

function pause(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(signal.reason as Error);
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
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

/** The reply fake/echo gives (exported for tests that check the stored text). */
export function fakeReply(request: Pick<ModelRequest, 'messages'>): string {
  const last = request.messages.at(-1);
  const text = (last?.content ?? [])
    .flatMap((part) =>
      part.type === 'text'
        ? [part.text]
        : part.type === 'image'
          ? [`[image ${part.mimeType}]`]
          : [toolTrafficText(part)],
    )
    .join(' ')
    .trim();
  return text === '' ? 'Echo: (nothing)' : `Echo: ${text}`;
}

export function fakeProvider(options: FakeOptions): ModelProvider {
  return {
    id: 'fake',
    async *stream(request): AsyncGenerator<ModelEvent> {
      const reply = fakeReply(request);
      if (request.model === 'fail' || reply.includes('[fail]')) {
        await pause(options.delayMs, request.signal);
        throw new ProviderError('unavailable', 'fake: down on purpose');
      }
      if (request.model === 'think') {
        for (const word of ['Thinking', ' it', ' over.']) {
          await pause(options.delayMs, request.signal);
          yield { type: 'thinking', text: word };
        }
      }
      const words = reply.split(/(?=\s)/);
      for (const [index, word] of words.entries()) {
        await pause(options.delayMs, request.signal);
        yield { type: 'text', text: word };
        if (index === 1 && reply.includes('[error]'))
          throw new ProviderError('server', 'fake: failed midway on purpose');
      }
      const input = request.messages.reduce(
        (sum, message) =>
          sum +
          message.content.reduce(
            (n, part) =>
              n +
              (part.type === 'text' ? part.text.length : part.type === 'image' ? 256 : toolTrafficText(part).length),
            0,
          ),
        request.system?.length ?? 0,
      );
      yield { type: 'usage', inputTokens: Math.ceil(input / 4), outputTokens: words.length };
      yield { type: 'done', reason: 'stop' };
    },
  };
}
