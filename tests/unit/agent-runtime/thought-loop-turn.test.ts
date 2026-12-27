/**
 * A thought loop inside one call is cut as it streams, and the turn carries on (2026-12-21, longrun Main: one
 * qwen4 call reasoned 8 minutes until the person stopped the turn; on 2026-12-20 another reasoned 381,391 characters
 * in 770 s cycling). Against a model that would loop forever:
 *
 *   - its call is ended (its request's signal aborted, its stream closed) once the same passage came 6 times;
 *   - the saved step keeps what came before and one copy; the person gets a note; the effort is lowered;
 *   - the next call is told what it repeated, and the turn ends done with the model's answer;
 *   - the MAX_THOUGHT_CUTS-th cut in one turn ends it `interrupted`, asking the person.
 *
 * Negative controls: without a breaker (or with the thoughtLoops protection off) the stream is never cut; varied
 * reasoning is never cut. (Mutant run by hand: with the loop not giving streamRound its watch, the first two cases
 * fail and the three controls pass.)
 */
import { describe, expect, it } from 'vitest';
import {
  CODE_PROFILE,
  createRuntime,
  DEFAULT_LOOP_BREAKER,
  MAX_THOUGHT_CUTS,
  type LoopBreakerSettings,
  type ModelEvent,
  type ModelPort,
  type ModelRequest,
} from '@cuckcode/agent-runtime';
import { done, fakePorts } from '@cuckcode/agent-runtime/testing';
import { CHECK_EVERY_CHARS } from '../../../packages/agent-runtime/src/loop/thought-loop.ts';
import { jsonSchemaOf } from './support.ts';

const LOOP = "I'll write the response.\n\nOK.\n\nHere.\n\nLet me write it.\n\nI'm calling the tools.\n\nOutput.\n\n";

/** A call: reasoning first (`loop`: the same passage until its signal goes, at most `cap` times), then its answer. */
interface Call {
  readonly loop?: string;
  readonly cap?: number;
  readonly answer?: readonly ModelEvent[];
}

function loopingModel(calls: readonly Call[]) {
  const requests: (ModelRequest & { effort?: string })[] = [];
  const closed: { aborted: boolean; copies: number }[] = [];
  const model: ModelPort = {
    async *stream(request) {
      const at = requests.length;
      requests.push(request);
      const call = calls[at] ?? { answer: [done('end_turn')] };
      const seen = { aborted: false, copies: 0 };
      closed.push(seen);
      try {
        if (call.loop !== undefined) {
          const cap = call.cap ?? 10_000;
          while (!request.signal.aborted && seen.copies < cap) {
            seen.copies += 1;
            for (const line of call.loop.split(/(?<=\n)/)) yield { type: 'thinking.delta', text: line };
            await Promise.resolve();
          }
        }
        if (!request.signal.aborted) for (const event of call.answer ?? [done('end_turn')]) yield event;
      } finally {
        seen.aborted = request.signal.aborted;
      }
    },
  };
  return { model, requests, closed };
}

async function run(calls: readonly Call[], loopBreaker?: LoopBreakerSettings) {
  const scripted = loopingModel(calls);
  const runtime = createRuntime(
    fakePorts({ model: scripted.model }),
    { ...CODE_PROFILE, toolFolders: [], maxStepsPerTurn: 10 },
    {
      jsonSchemaOf,
      ...(loopBreaker === undefined ? {} : { loopBreaker }),
      modelChoice: () => ({ modelId: null, effort: 'max' }),
    },
  );
  const session = await runtime.createSession({
    projectId: 'p1',
    title: 'loop',
    mode: 'bypass',
    ceiling: { max: 'bypass', reason: 'keys' },
  });
  const turn = await runtime.runTurn(
    session.id,
    'Fix the brake.',
    { emit: () => undefined, askPerson: () => Promise.resolve('allow_once') },
    new AbortController().signal,
  );
  return { turn, ...scripted };
}

const lastUserText = (request: ModelRequest | undefined): string =>
  (request?.messages.at(-1)?.content ?? []).map((part) => (part.type === 'text' ? part.text : '')).join('');

const answer = (text: string): ModelEvent[] => [{ type: 'text.delta', text }, done('end_turn')];

describe('a thought loop in one call', () => {
  it('is cut as it streams; the turn goes on and ends with the answer', async () => {
    const { turn, requests, closed } = await run(
      [{ loop: LOOP }, { answer: answer('The brake now holds the car flat.') }],
      DEFAULT_LOOP_BREAKER,
    );
    // The looping call was ended (its signal aborted) after six copies, at the watch's next look.
    expect(closed[0]?.aborted).toBe(true);
    expect(closed[0]?.copies).toBeGreaterThanOrEqual(6);
    expect(closed[0]?.copies).toBeLessThanOrEqual(6 + Math.ceil(CHECK_EVERY_CHARS / LOOP.length) + 1);
    expect(turn.status).toBe('done');
    // The saved step keeps one copy, and is marked cut (no calls).
    const first = turn.steps[0];
    expect(first?.kind === 'model' && first.stopReason).toBe('max_tokens');
    // (The watch looks mid-copy, so the one copy kept may be the cycle from another of its lines: under two cycles.)
    const kept = first?.kind === 'model' ? (first.thinking ?? '') : '';
    expect(kept.startsWith(LOOP.trimEnd())).toBe(true);
    expect(kept.length).toBeLessThan(2 * LOOP.length);
    // The model is told what it repeated; the effort comes down one level for the next call.
    const told = lastUserText(requests[1]);
    expect(told).toMatch(
      /^\[Cuck Code loop check\] Your reasoning was cut: it repeated the same passage (\d+) times in a row/,
    );
    expect(Number(/passage (\d+) times/.exec(told)?.[1])).toBeGreaterThanOrEqual(6);
    expect(told).toContain("I'll write the response.");
    expect(told).toContain('Take the next concrete step');
    expect(requests.map((request) => request.effort)).toEqual(['max', 'xhigh']);
    const notes = turn.notes?.map((note) => note.text) ?? [];
    expect(notes).toHaveLength(2);
    expect(notes[0]).toMatch(
      /^Cut a thought loop: its reasoning repeated the same passage \d+ times in a row \(".*I'll write the response\..*"\)\. The agent was told and carried on\.$/,
    );
    expect(notes[1]).toBe(
      'Effort lowered from Max to Extra high for up to 2 steps to break a loop (the same passage over and over).',
    );
  });

  it(`cut number ${String(MAX_THOUGHT_CUTS)} in one turn ends it, asking the person`, async () => {
    const loops = Array.from({ length: MAX_THOUGHT_CUTS }, () => ({ loop: LOOP }));
    const { turn, requests } = await run([...loops, { answer: answer('never') }], DEFAULT_LOOP_BREAKER);
    expect(requests).toHaveLength(MAX_THOUGHT_CUTS);
    expect(turn.status).toBe('interrupted');
    expect(turn.error).toContain('Stopped a thought loop');
    expect(turn.error).toContain(`it was cut ${String(MAX_THOUGHT_CUTS)} times this turn`);
  });

  it('negative control: with the thoughtLoops protection off the stream is never cut', async () => {
    const { turn, closed } = await run([{ loop: LOOP, cap: 9, answer: answer('done') }], {
      ...DEFAULT_LOOP_BREAKER,
      overthinking: false,
    });
    expect(closed[0]).toEqual({ aborted: false, copies: 9 });
    expect(turn.status).toBe('done');
  });

  it('negative control: without a breaker the stream is never cut', async () => {
    const { turn, closed } = await run([{ loop: LOOP, cap: 9, answer: answer('done') }]);
    expect(closed[0]?.copies).toBe(9);
    expect(turn.status).toBe('done');
  });

  it('negative control: long varied reasoning is never cut', async () => {
    const varied = Array.from({ length: 400 }, (_, i) => `Cell ${String(i)} lifts the grid by ${String(i % 7)} cm.\n`);
    const { turn, closed } = await run(
      [{ loop: varied.join(''), cap: 1, answer: answer('done') }],
      DEFAULT_LOOP_BREAKER,
    );
    expect(closed[0]).toEqual({ aborted: false, copies: 1 });
    expect(turn.status).toBe('done');
    expect(turn.notes ?? []).toEqual([]);
  });
});

describe('a call the person stops', () => {
  it('keeps what it reasoned so far on its step (the port throws when its request goes, like a fetch)', async () => {
    const stop = new AbortController();
    const model: ModelPort = {
      async *stream(request) {
        yield { type: 'thinking.delta', text: 'The brake path still runs through the locked-wheel impulse. ' };
        yield { type: 'thinking.delta', text: 'Let me read vehicle.ts again.' };
        // The stream hangs until the request is aborted, then throws, as an aborted fetch does.
        await new Promise<never>((_, reject) => {
          const fail = () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          };
          if (request.signal.aborted) fail();
          else request.signal.addEventListener('abort', fail);
        });
      },
    };
    const runtime = createRuntime(
      fakePorts({ model }),
      { ...CODE_PROFILE, toolFolders: [], maxStepsPerTurn: 4 },
      { jsonSchemaOf, loopBreaker: DEFAULT_LOOP_BREAKER },
    );
    const session = await runtime.createSession({
      projectId: 'p1',
      title: 'stop',
      mode: 'bypass',
      ceiling: { max: 'bypass', reason: 'keys' },
    });
    let reasoned = '';
    const turn = await runtime.runTurn(
      session.id,
      'Fix the brake.',
      {
        emit: (event) => {
          if (event.type === 'thinking.delta') {
            reasoned += event.text;
            if (reasoned.endsWith('again.')) stop.abort();
          }
        },
        askPerson: () => Promise.resolve('allow_once'),
      },
      stop.signal,
    );
    expect(turn.status).toBe('stopped');
    const step = turn.steps[0];
    expect(step?.kind).toBe('model');
    expect(step?.kind === 'model' ? step.stopReason : null).toBe('cancelled');
    expect(step?.kind === 'model' ? step.thinking : null).toBe(
      'The brake path still runs through the locked-wheel impulse. Let me read vehicle.ts again.',
    );
  });
});
