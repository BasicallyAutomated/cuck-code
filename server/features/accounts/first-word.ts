/**
 * A model call that never starts answering ends, at a bound, as a timeout (issues 2026-12-15
 * person-chat-no-first-word-timeout): a call to the local Qwen gateway hung about fifteen minutes with no word, in a
 * person's own chat, before anything was said. Workers got the same bound in their crew (agent-runtime's
 * subagents/crew.ts › WORKER_FIRST_WORD_MS); this one is the billing router's, per hop (./billing.ts), so a silent hop
 * is handled like any timeout: the person's pick ends saying so in words naming the model (./picked-model.ts), a
 * chain goes on to its next model.
 *
 * The bound runs while the call has said nothing: from the request until its first word (text, reasoning or a tool
 * call), and again after its server says the model is ready. A server's own "starting" or "busy" wait is its
 * provider's to bound (LOCAL_MODEL_START_MS, the GPU fleet's load limit), never this one's.
 */
import { firstEvent } from '../../core/llm/gateway.ts';
import { ProviderError, type ModelEvent } from '../../core/llm/types.ts';

/** A hop whose model said nothing for `waitedMs`: a timeout like any other, worded as "did not start answering". */
export class FirstWordTimeout extends ProviderError {
  readonly waitedMs: number;
  constructor(model: string, waitedMs: number) {
    super('timeout', `${model} did not start answering in ${minutes(waitedMs)}`);
    this.name = 'FirstWordTimeout';
    this.waitedMs = waitedMs;
  }
}

/** "5 min", "90 s": how long a bound is, in the words a reply says it with. */
export function minutes(ms: number): string {
  return ms >= 60_000 && ms % 60_000 === 0 ? `${String(ms / 60_000)} min` : `${String(Math.round(ms / 1000))} s`;
}

/**
 * Whether the bound runs after `event`: a server's "starting"/"busy" stops it (its provider bounds that wait), its
 * "ready" starts it again, and anything else (an answer, its usage, the call's end) stops it for good: null.
 */
export function boundAfter(event: ModelEvent): boolean | null {
  return event.type === 'status' ? event.status === 'model-ready' : null;
}

/**
 * `events` as they come, failing with `FirstWordTimeout` once the bound has run `ms` with no event (see the header).
 * `stop` gives the hop up (its request's own signal), so a request that hangs is never left open.
 */
export async function* firstWordBound(
  events: AsyncIterable<ModelEvent>,
  ms: number,
  model: string,
  stop: () => void,
): AsyncGenerator<ModelEvent> {
  const iterator = events[Symbol.asyncIterator]();
  let running: boolean | null = true;
  let ended = false;
  try {
    for (;;) {
      let next: IteratorResult<ModelEvent>;
      if (running === true) {
        // Set by the timeout's callback: the cast keeps TypeScript from narrowing it to its first value.
        let silent = false as boolean;
        try {
          next = await firstEvent(iterator, ms, () => {
            silent = true;
            stop();
          });
        } catch (error) {
          throw silent ? new FirstWordTimeout(model, ms) : error;
        }
      } else next = await iterator.next();
      if (next.done === true) {
        ended = true;
        return;
      }
      if (running !== null) running = boundAfter(next.value);
      yield next.value;
    }
  } finally {
    // Given up on (its bound, or its reader stopped reading): the hop's own stream is closed too, never left open.
    if (!ended) void Promise.resolve(iterator.return?.()).catch(() => undefined);
  }
}
