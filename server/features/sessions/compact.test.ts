/**
 * `/compact` (./compact.ts): on a long stand-in session, compacting writes ONE compaction record, the next turn's
 * model request carries the summary in place of the old turns (the system prompt is the same as before), a focus text
 * reaches the summariser, and a session that is answering is refused.
 */
import {
  createRuntime,
  memoryJournal,
  type Clock,
  type ModelEvent,
  type Turn,
  type TurnIo,
} from '@cuckcode/agent-runtime';
import { CODE_PROFILE } from '@cuckcode/agent-runtime/profiles';
import { done, fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { describe, expect, it } from 'vitest';
import { compactWith } from './compact.ts';
import { withCompactions } from './compaction-parts.ts';
import { messagesOf } from './view.ts';

const io: TurnIo = { emit: () => undefined, askPerson: () => Promise.resolve('allow_once') };
const clock: Clock = { now: () => Date.now(), sleep: () => Promise.resolve() };
const say = (text: string): readonly ModelEvent[] => [{ type: 'text.delta', text }, done('end_turn')];
const signal = new AbortController().signal;
const textOf = (messages: readonly { readonly content: readonly { readonly type: string }[] }[]): string =>
  JSON.stringify(messages);

/** `turns` turns of a question and a long answer (`answerChars` more characters each: ~760 tokens a turn by default). */
async function longSession(turns: number, extra: readonly (readonly ModelEvent[])[], answerChars = 3_000) {
  const model = scriptedModel([
    ...Array.from({ length: turns }, (_, at) => say(`answer ${String(at)} about the topic ${'x'.repeat(answerChars)}`)),
    ...extra,
  ]);
  const journal = memoryJournal();
  const runtime = createRuntime(fakePorts({ model, clock }), CODE_PROFILE, {
    jsonSchemaOf: () => ({ type: 'object' }),
    journal,
  });
  const session = await runtime.createSession({
    projectId: 'p',
    title: 't',
    mode: 'plan',
    ceiling: { max: 'acceptEdits', reason: 'keys' },
  });
  const done: Turn[] = [];
  for (let at = 0; at < turns; at += 1)
    done.push(await runtime.runTurn(session.id, `question ${String(at)}`, io, signal));
  return { runtime, model, journal, session, done };
}

describe('compacting a conversation now', () => {
  it('writes one compaction record; the next turn sends the summary, not the old turns', async () => {
    const { runtime, model, journal, session } = await longSession(8, [say('SUMMARY of the early work'), say('next')]);
    const before = model.requests.length;
    const result = await compactWith({ runtime, running: false, sessionId: session.id, focus: null, signal });
    expect(result.compacted).toBe(true);
    expect(result.tokensAfter).toBeLessThan(result.tokensBefore);
    // Eight turns of ~760 tokens: /compact keeps at most a third of the history (~2k), so the newest two stay whole.
    expect(result.summarisedTurns).toBe(6);
    expect(model.requests.length).toBe(before + 1); // one summariser call
    const records = (await journal.forSession(session.id)).filter((entry) => entry.record.kind === 'compaction');
    expect(records).toHaveLength(1);

    await runtime.runTurn(session.id, 'question 8', io, signal);
    const request = model.requests.at(-1);
    const sent = textOf(request?.messages ?? []);
    expect(sent).toContain('SUMMARY of the early work');
    expect(sent).not.toContain('question 0');
    expect(sent).not.toContain('question 5');
    expect(sent).toContain('question 6'); // the newest turns stay whole
    // The fixed block never moves: the same system prompt as a turn before the compaction.
    const first = model.requests[1];
    expect(request?.system).toBe(first?.system);
    // The summary is reused byte for byte, not re-cut: no second record, no second summariser call.
    expect((await journal.forSession(session.id)).filter((entry) => entry.record.kind === 'compaction')).toHaveLength(
      1,
    );
  });

  it('hands the focus text to the summariser', async () => {
    const { runtime, model, session } = await longSession(6, [say('S')]);
    await compactWith({ runtime, running: false, sessionId: session.id, focus: 'keep the API decisions', signal });
    expect(model.requests.at(-1)?.system).toContain('keep the API decisions');
  });

  it('says so when there is too little to summarise, and refuses while a reply is running', async () => {
    // Two short turns: a summary would save nothing.
    const { runtime, model, session } = await longSession(2, [], 0);
    const calls = model.requests.length;
    expect(await compactWith({ runtime, running: false, sessionId: session.id, focus: null, signal })).toMatchObject({
      compacted: false,
    });
    expect(model.requests.length).toBe(calls);
    await expect(compactWith({ runtime, running: true, sessionId: session.id, focus: null, signal })).rejects.toThrow(
      /after this reply finishes/,
    );
  });

  it('lists the compaction as a message part with its counts, and the next model request never carries it', async () => {
    const {
      runtime,
      model,
      journal,
      session,
      done: ran,
    } = await longSession(8, [say('SUMMARY of the early work'), say('next')]);
    const done = await compactWith({ runtime, running: false, sessionId: session.id, focus: 'the API', signal });
    const ninth = await runtime.runTurn(session.id, 'question 8', io, signal);
    const turns = [...ran, ninth];
    const messages = withCompactions(
      turns.flatMap((turn, index) => [...messagesOf(turn, index)]),
      await journal.forSession(session.id),
    );
    const parts = messages.flatMap((message) => message.parts ?? []).filter((part) => part.type === 'compaction');
    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatchObject({
      type: 'compaction',
      tokensBefore: done.tokensBefore,
      tokensAfter: done.tokensAfter,
      focus: 'the API',
      trigger: 'manual',
    });
    // It follows the eighth reply (the newest turn when it was written), before the ninth question's turn.
    const at = messages.findIndex((message) => (message.parts ?? []).some((part) => part.type === 'compaction'));
    expect(messages[at]?.id).toBe(turns[7]?.id);
    expect(textOf(model.requests.at(-1)?.messages ?? [])).not.toContain('compaction');
  });
});
