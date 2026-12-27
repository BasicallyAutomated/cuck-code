/**
 * The first-word bound of a model call (./first-word.ts; issues 2026-12-15 person-chat-no-first-word-timeout): a
 * silent call ends as a timeout and its request is given up; a server's own "starting"/"busy" wait is not bounded
 * here, its "ready" starts the bound again; once the model has said a word, no wait ends it.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ModelEvent } from '../../core/llm/types.ts';
import { boundAfter, FirstWordTimeout, firstWordBound, minutes } from './first-word.ts';

const BOUND = 40;

/** A stream that yields each item after its pause (ms); 'hang' never yields again, until `stopped`. */
function script(
  items: readonly (ModelEvent | { readonly pause: number } | 'hang')[],
  stopped: AbortSignal,
): AsyncIterable<ModelEvent> {
  return {
    async *[Symbol.asyncIterator]() {
      for (const item of items) {
        if (item === 'hang')
          await new Promise((_, reject) => {
            stopped.addEventListener('abort', () => {
              reject(new Error('aborted'));
            });
          });
        else if ('pause' in item) await new Promise((resolve) => setTimeout(resolve, item.pause));
        else yield item;
      }
    },
  };
}

async function drain(
  items: readonly (ModelEvent | { readonly pause: number } | 'hang')[],
): Promise<{ readonly seen: ModelEvent[]; readonly error: unknown; readonly stopped: boolean }> {
  const stop = new AbortController();
  const seen: ModelEvent[] = [];
  try {
    for await (const event of firstWordBound(script(items, stop.signal), BOUND, 'Qwen4 35B-A3B (local)', () => {
      stop.abort();
    }))
      seen.push(event);
    return { seen, error: null, stopped: stop.signal.aborted };
  } catch (error) {
    return { seen, error, stopped: stop.signal.aborted };
  }
}

const text: ModelEvent = { type: 'text', text: 'hi' };
const done: ModelEvent = { type: 'done', reason: 'stop' };
const starting: ModelEvent = { type: 'status', status: 'model-starting' };
const ready: ModelEvent = { type: 'status', status: 'model-ready' };

describe('the first-word bound of a model call', () => {
  it('ends a call that never says a word as a timeout naming the model, and gives its request up', async () => {
    const { error, stopped } = await drain(['hang']);
    expect(error).toBeInstanceOf(FirstWordTimeout);
    expect((error as FirstWordTimeout).failure).toBe('timeout');
    expect((error as Error).message).toBe('Qwen4 35B-A3B (local) did not start answering in 0 s');
    expect(stopped).toBe(true);
  });

  it('leaves a server’s own "starting" wait to its provider, past the bound', async () => {
    const { seen, error } = await drain([starting, { pause: BOUND * 3 }, text, done]);
    expect(error).toBeNull();
    expect(seen).toEqual([starting, text, done]);
  });

  it('starts the bound again once the server says the model is ready', async () => {
    const { seen, error } = await drain([starting, { pause: BOUND * 2 }, ready, 'hang']);
    expect(seen).toEqual([starting, ready]);
    expect(error).toBeInstanceOf(FirstWordTimeout);
  });

  it('never ends a call that has started answering, however long it pauses after', async () => {
    const { seen, error } = await drain([text, { pause: BOUND * 3 }, text, done]);
    expect(error).toBeNull();
    expect(seen).toEqual([text, text, done]);
  });

  it('says a bound in minutes when whole, else in seconds', () => {
    expect(minutes(5 * 60_000)).toBe('5 min');
    expect(minutes(90_000)).toBe('90 s');
  });

  const events = fc.oneof(
    fc.constant<ModelEvent>(text),
    fc.constant<ModelEvent>({ type: 'thinking', text: 'hmm' }),
    fc.constant<ModelEvent>({ type: 'tool_call', id: 'c', name: 'read_file', input: '{}' }),
    fc.constant<ModelEvent>({ type: 'usage', inputTokens: 1, outputTokens: 1 }),
    fc.constant<ModelEvent>(done),
    fc.constantFrom<ModelEvent>(starting, ready, { type: 'status', status: 'model-busy' }),
  );

  it('property: only "ready" starts the bound, a server wait stops it, anything else ends it for good', () => {
    fc.assert(
      fc.property(events, (event) => {
        const after = boundAfter(event);
        if (event.type !== 'status') expect(after).toBeNull();
        else expect(after).toBe(event.status === 'model-ready');
      }),
    );
  });

  it('property: a call that answers in time comes through whole and in order', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(events, { maxLength: 8 }), async (list) => {
        const { seen, error } = await drain(list);
        expect(error).toBeNull();
        expect(seen).toEqual(list);
      }),
      { numRuns: 50 },
    );
  });
});
