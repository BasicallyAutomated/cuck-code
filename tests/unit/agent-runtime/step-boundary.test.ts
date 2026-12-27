/**
 * The step boundary (A2.22, A2.23): what the host's inbox holds (a test result, a peer's message) reaches the model at
 * the next step boundary: with the turn's opening input, or in the user message that carries a round's tool results,
 * after them, never in the middle of a tool call. Each item once. A host whose inbox throws delivers nothing and the
 * turn carries on. Negative control: a runtime without the boundary never hands the model anything.
 */
import { describe, expect, it } from 'vitest';
import {
  CODE_PROFILE,
  ceilingFor,
  createRuntime,
  type ModelEvent,
  type ModelMessage,
  type ModelPort,
  type SurfaceProfile,
} from '@cuckcode/agent-runtime';
import { done, fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { jsonSchemaOf, noteTools, person, type Effects } from './support.ts';

const PROFILE: SurfaceProfile = { ...CODE_PROFILE, toolFolders: ['local'], maxStepsPerTurn: 20 };
const call = (id: string, path: string): ModelEvent => ({ type: 'tool_use', id, name: 'write_note', input: { path } });
const ceiling = ceilingFor({ has: () => false });

/** The messages of each model call AS SENT (the loop keeps appending to the same array afterwards). */
type Sent = readonly ModelMessage[];

/** Every text block of the n-th call's LAST message (the one the boundary adds to). */
function lastTexts(sent: readonly Sent[], n: number): string[] {
  const last = sent[n]?.at(-1);
  return (last?.content ?? []).flatMap((part) => (part.type === 'text' ? [part.text] : []));
}

async function scenario(withBoundary: boolean, failing = false) {
  const effects: Effects = { writes: [], hangNext: false };
  const script = scriptedModel([
    [call('c1', 'a.md'), done('tool_use')],
    [{ type: 'text.delta', text: 'ok' }, done('end_turn')],
  ]);
  const sent: Sent[] = [];
  const model: ModelPort & { readonly requests: unknown[] } = {
    requests: script.requests,
    stream(request) {
      sent.push(request.messages.map((message) => ({ ...message, content: [...message.content] })));
      return script.stream(request);
    },
  };
  const ports = fakePorts({ model });
  const inbox: string[] = ['<event source="tests">lane a: 2 of 5 failed on abc1234.</event>'];
  const asked: number[] = [];
  const afters: (readonly string[])[] = [];
  const runtime = createRuntime(ports, PROFILE, {
    jsonSchemaOf,
    extraToolSets: [noteTools(effects)],
    ...(withBoundary
      ? {
          boundary: (_session: unknown, _signal: AbortSignal, after: readonly string[]) => {
            asked.push(model.requests.length);
            afters.push(after);
            if (failing) return Promise.reject(new Error('inbox down'));
            return Promise.resolve(inbox.splice(0));
          },
        }
      : {}),
  });
  const session = await runtime.createSession({ projectId: 'p', title: 't', mode: 'acceptEdits', ceiling });
  const io = person();
  const original = io.emit.bind(io);
  io.emit = (event) => {
    original(event);
    // A peer's message lands while the tool runs (its step is told after the call finished).
    if (event.type === 'step' && event.step.kind === 'tool') inbox.push('<peer_message from="b">hi</peer_message>');
  };
  const turn = await runtime.runTurn(session.id, 'write a note', io, new AbortController().signal);
  return { turn, sent, asked, afters, inbox, effects };
}

describe('the step boundary', () => {
  it('hands the inbox to the model with the opening input and after a round’s tool results, each item once', async () => {
    const { turn, sent, asked, afters, inbox, effects } = await scenario(true);
    expect(turn.status).toBe('done');
    expect(effects.writes).toEqual(['a.md']);
    // Asked before the first model call and once after the round's tool, never while a tool runs.
    expect(asked).toEqual([0, 1]);
    // It is told what the round ran: nothing at the opening, the note after the first round.
    expect(afters).toEqual([[], ['write_note']]);
    expect(lastTexts(sent, 0)).toEqual([
      'write a note',
      '<event source="tests">lane a: 2 of 5 failed on abc1234.</event>',
    ]);
    const round = sent[1]?.at(-1)?.content ?? [];
    expect(round.map((part) => part.type)).toEqual(['tool_result', 'text']);
    expect(lastTexts(sent, 1)).toEqual(['<peer_message from="b">hi</peer_message>']);
    expect(inbox).toEqual([]);
  });

  it('a failing inbox delivers nothing and the turn carries on', async () => {
    const { turn, sent } = await scenario(true, true);
    expect(turn.status).toBe('done');
    expect(lastTexts(sent, 0)).toEqual(['write a note']);
    expect(lastTexts(sent, 1)).toEqual([]);
  });

  it('negative control: without the boundary the model never sees what arrived', async () => {
    const { sent, inbox } = await scenario(false);
    const all = sent.flatMap((messages) =>
      messages.flatMap((message) => message.content.flatMap((part) => (part.type === 'text' ? [part.text] : []))),
    );
    expect(all.some((text) => text.includes('peer_message') || text.includes('<event'))).toBe(false);
    expect(inbox).toHaveLength(2);
  });
});
