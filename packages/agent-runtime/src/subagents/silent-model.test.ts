/**
 * A worker that has not had a word from its model says why, and one whose model stays silent ends with an error.
 * Reported 2026-12-14 (one room, qwen4-workers-never-start): two workers started with model qwen4-35b-a3b sat at
 * steps 0, modelId null, doingNow null for 7 and 10 minutes, and no error was ever said. The ledger that day: the
 * workers' Qwen calls hung about fifteen minutes each before failing, with nothing shown meanwhile.
 *
 *  - while its model call has had no answer, its progress says it waits for its model (by name), and for how long it
 *    may; a server that says it is starting its model or finishing another answer is said as that;
 *  - a call with no word for `WORKER_FIRST_WORD_MS` ends the round `failed`, its error naming the model and the wait;
 *    a server's own "starting" or "busy" wait is bounded by the server's provider, not this deadline;
 *  - a worker waiting for a place in the crew says so.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ModelEvent, ModelRequest } from '../ports.ts';
import { manualClock } from '../testing/index.ts';
import type { WorkerModel } from '../types.ts';
import { modelWaitLine, silentModelError, WORKER_FIRST_WORD_MS } from './crew.ts';
import { fixture, say, spec } from './fixture.test-support.ts';

const QWEN: WorkerModel = {
  modelId: 'openai/qwen4-35b-a3b',
  displayName: 'Qwen4 35B-A3B (local, 256K)',
  tier: 'standard',
  asked: 'qwen4-35b-a3b',
  effort: null,
};

/** A model call that answers nothing until its turn is stopped. */
async function* silent(request: ModelRequest): AsyncGenerator<ModelEvent> {
  await new Promise<never>((_, reject) => {
    request.signal.addEventListener('abort', () => {
      reject(request.signal.reason as Error);
    });
  });
  yield* say('never');
}

/** Lets the crew's promises and timers settle (real time; the crew's own clock is the test's). */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
/** The outcome if it is in by now, else 'running'. */
const now = <T>(outcome: Promise<T>) => Promise.race([outcome, settle().then(() => 'running' as const)]);

describe('a worker whose model has not answered', () => {
  it('says it waits for its model, then ends failed with why once the model stays silent', async () => {
    const clock = manualClock();
    const f = await fixture({ behaviour: () => say('unused'), stream: silent, limit: null, clock });
    const started = await f.crew.start({ parentSessionId: f.root.id, spec: spec({ worker: QWEN }) });
    await settle();
    const waiting = f.crew.progress(started.subagentId);
    expect(waiting).toMatchObject({ steps: 0, modelId: null, status: 'working' });
    expect(waiting?.doingNow).toBe(
      'waiting for Qwen4 35B-A3B (local, 256K) to start answering (it ends with an error after 5 min without a word)',
    );
    clock.advance(WORKER_FIRST_WORD_MS - 1);
    expect(await now(started.outcome)).toBe('running');
    clock.advance(1);
    const outcome = await now(started.outcome);
    expect(outcome).toMatchObject({ status: 'failed', stopCause: null });
    expect(outcome === 'running' ? null : outcome.error).toBe(
      'Qwen4 35B-A3B (local, 256K) did not start answering in 5 min, so this round ended: nothing else was asked in ' +
        'its place. Start the worker again (on this model once its server answers, or on another).',
    );
    f.crew.dispose();
  });

  it('says what the model’s server said it waits for, and leaves that wait to the server’s own limit', async () => {
    const clock = manualClock();
    let release: () => void = () => undefined;
    const freed = new Promise<void>((resolve) => {
      release = resolve;
    });
    const busy = async function* (): AsyncGenerator<ModelEvent> {
      yield {
        type: 'thinking.delta',
        text: 'The local model’s machine is finishing another answer first…',
        waiting: 'model-busy',
      };
      await freed;
      yield* say('done');
    };
    const f = await fixture({ behaviour: () => say('unused'), stream: busy, limit: null, clock });
    const started = await f.crew.start({ parentSessionId: f.root.id, spec: spec({ worker: QWEN }) });
    await settle();
    expect(f.crew.progress(started.subagentId)?.doingNow).toBe(
      'waiting for Qwen4 35B-A3B (local, 256K): its server is finishing another answer first',
    );
    clock.advance(2 * WORKER_FIRST_WORD_MS);
    expect(await now(started.outcome)).toBe('running');
    release();
    expect(await started.outcome).toMatchObject({ status: 'done', summary: 'done' });
    expect(f.crew.progress(started.subagentId)?.doingNow).toBeNull();
    f.crew.dispose();
  });

  it('a worker waiting for a place in the crew says so', async () => {
    const f = await fixture({ behaviour: () => say('unused'), stream: silent, limit: 1 });
    const first = await f.crew.start({ parentSessionId: f.root.id, spec: spec({ worker: QWEN, title: 'first' }) });
    const second = await f.crew.start({ parentSessionId: f.root.id, spec: spec({ worker: QWEN, title: 'second' }) });
    await settle();
    expect(f.crew.progress(second.subagentId)).toMatchObject({
      status: 'starting',
      doingNow: 'waiting for a place to run: 1 in line, 1 worker of this chat runs at a time',
    });
    f.crew.stop(first.subagentId);
    await settle();
    expect(f.crew.progress(second.subagentId)?.doingNow).toMatch(/^waiting for Qwen4 35B-A3B/);
    f.crew.dispose();
  });
});

describe('the model-wait words', () => {
  it('always name the model, say what it waits for, and only a plain silence names the deadline', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1 }),
        fc.constantFrom(undefined, 'model-starting' as const, 'model-busy' as const),
        fc.option(fc.string({ minLength: 1 }), { nil: undefined }),
        (model, note, detail) => {
          const line = modelWaitLine(model, {
            kind: 'model',
            at: 0,
            ...(note === undefined ? {} : { note }),
            ...(detail === undefined ? {} : { detail }),
          });
          expect(line.startsWith(`waiting for ${model}`)).toBe(true);
          expect(line.includes('ends with an error after 5 min')).toBe(note === undefined);
          if (note === 'model-starting' && detail !== undefined) expect(line.endsWith(`(${detail})`)).toBe(true);
          expect(silentModelError(model).startsWith(`${model} did not start answering in 5 min`)).toBe(true);
        },
      ),
    );
  });
});
