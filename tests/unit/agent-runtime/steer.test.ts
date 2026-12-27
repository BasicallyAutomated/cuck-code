/**
 * Steering in the turn loop (2026-11-29): a message the host holds for the running turn reaches the model at the next step boundary, AFTER the
 * round's tool results and before the next model call, exactly once, in order; the turn keeps it where it landed
 * (`Turn.steers`), and the next turn's history carries it there once. A message that arrives during the last model call
 * is not taken by this turn (the host starts the next one with it). A failing source delivers nothing; the turn goes on.
 * Negative control: a runtime without `steers` never hands the model what the person sent.
 */
import { describe, expect, it } from 'vitest';
import {
  CODE_PROFILE,
  ceilingFor,
  createRuntime,
  type ModelEvent,
  type ModelMessage,
  type ModelPort,
  type SteerMessage,
  type SurfaceProfile,
} from '@cuckcode/agent-runtime';
import { done, fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { jsonSchemaOf, noteTools, person, type Effects } from './support.ts';

const PROFILE: SurfaceProfile = { ...CODE_PROFILE, toolFolders: ['local'], maxStepsPerTurn: 20 };
const write = (id: string, path: string): ModelEvent => ({
  type: 'tool_use',
  id,
  name: 'write_note',
  input: { path },
});
const ceiling = ceilingFor({ has: () => false });

/** Every text block of the person's messages of a call. */
const personTexts = (messages: readonly ModelMessage[]): string[] =>
  messages
    .filter((message) => message.role === 'user')
    .flatMap((message) => message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])));

const mentions = (messages: readonly ModelMessage[], words: string): number =>
  personTexts(messages).filter((text) => text.includes(words)).length;

/**
 * A two-round turn (a write, then the answer) and a second turn. `arrive` says when the person's message reaches the
 * host's queue: while the write runs (before the boundary), or while the last answer is written (after it).
 */
async function scenario(options: {
  readonly steering: boolean;
  readonly arrive: 'mid-step' | 'last-call';
  readonly failing?: boolean;
}) {
  const effects: Effects = { writes: [], hangNext: false };
  const queue: SteerMessage[] = [];
  const script = scriptedModel([
    [write('c1', 'a.md'), done('tool_use')],
    (request) => {
      // The last answer is being written: a message that arrives now is past this turn's last boundary.
      if (options.arrive === 'last-call' && request.messages.length > 0) queue.push({ id: 's1', text: 'say BANANA' });
      return [{ type: 'text.delta', text: 'done' }, done('end_turn')];
    },
    [{ type: 'text.delta', text: 'second' }, done('end_turn')],
  ]);
  const sent: ModelMessage[][] = [];
  const model: ModelPort & { readonly requests: unknown[] } = {
    requests: script.requests,
    stream(request) {
      sent.push(structuredClone([...request.messages]));
      return script.stream(request);
    },
  };
  const ports = fakePorts({ model });
  const asked: number[] = [];
  const runtime = createRuntime(ports, PROFILE, {
    jsonSchemaOf,
    extraToolSets: [noteTools(effects)],
    ...(options.steering
      ? {
          steers: (_session: unknown, atStep: number) => {
            asked.push(atStep);
            if (options.failing === true) return Promise.reject(new Error('queue down'));
            return Promise.resolve(queue.splice(0));
          },
        }
      : {}),
  });
  const session = await runtime.createSession({ projectId: 'p', title: 't', mode: 'acceptEdits', ceiling });
  const io = person();
  const original = io.emit.bind(io);
  let sentOnce = false;
  io.emit = (event) => {
    original(event);
    // The person sends it (once) while the write runs: its model step is told before the call runs.
    if (options.arrive === 'mid-step' && !sentOnce && event.type === 'step' && event.step.kind === 'model') {
      sentOnce = true;
      queue.push({ id: 's1', text: 'say BANANA' });
    }
  };
  const turn = await runtime.runTurn(session.id, 'write a note', io, new AbortController().signal);
  const second = await runtime.runTurn(session.id, 'and now?', person(), new AbortController().signal);
  return { turn, second, sent, asked, queue, effects };
}

describe('steering: the person’s messages while a turn runs', () => {
  it('lands at the next step boundary after the round’s results, once, and is kept on the turn', async () => {
    const { turn, sent, asked, queue, effects } = await scenario({ steering: true, arrive: 'mid-step' });
    expect(turn.status).toBe('done');
    expect(effects.writes).toEqual(['a.md']);
    // Asked before each model call of the turn: before the first (nothing yet), before the second (it landed).
    expect(asked.slice(0, 2)).toEqual([0, 2]);
    expect(mentions(sent[0] ?? [], 'say BANANA')).toBe(0);
    const round = sent[1]?.at(-1);
    expect(round?.content.map((part) => part.type)).toEqual(['tool_result', 'text']);
    expect(mentions(sent[1] ?? [], 'say BANANA')).toBe(1);
    expect(turn.steers).toEqual([{ id: 's1', text: 'say BANANA', afterStep: 2 }]);
    expect(queue).toEqual([]);
    // The next turn's history carries it once, after the write's result, before the answer.
    expect(mentions(sent[2] ?? [], 'say BANANA')).toBe(1);
  });

  it('one that arrives during the last model call is left for the next turn', async () => {
    const { turn, sent, queue } = await scenario({ steering: true, arrive: 'last-call' });
    expect(turn.status).toBe('done');
    expect(turn.steers).toBeUndefined();
    // The second turn (the host would start it with the message) takes it at its first boundary, as it opens.
    expect(mentions(sent[1] ?? [], 'say BANANA')).toBe(0);
    expect(mentions(sent[2] ?? [], 'say BANANA')).toBe(1);
    expect(queue).toEqual([]);
  });

  it('a failing source hands over nothing and the turn carries on', async () => {
    const { turn, second } = await scenario({ steering: true, arrive: 'mid-step', failing: true });
    expect(turn.status).toBe('done');
    expect(second.status).toBe('done');
    expect(turn.steers).toBeUndefined();
  });

  it('negative control: without `steers` the model never sees what the person sent', async () => {
    const { sent, queue } = await scenario({ steering: false, arrive: 'mid-step' });
    expect(sent.every((messages) => mentions(messages, 'say BANANA') === 0)).toBe(true);
    expect(queue).toHaveLength(1);
  });
});
