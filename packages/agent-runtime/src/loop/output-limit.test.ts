/**
 * A model call that hits its output limit does not end the turn (apphost, 2026-11-25: GLM 5.3 wrote 8,192 tokens,
 * most likely of a write_file call, and the turn ended `interrupted`). Against a scripted model:
 *
 *   - plain text cut: the partial goes back as the assistant's and the model is asked to continue; the reply reads as
 *     one text;
 *   - cut inside a call's arguments: that call is never run, its result says it was cut off and to split the change;
 *     a call of the same answer that arrived whole runs; an adapter that drops the unfinished call (only its draft
 *     was seen) is answered the same way;
 *   - after MAX_OUTPUT_LIMIT_CONTINUES hits in a row the turn ends `interrupted`, saying what to do.
 *
 * Negative controls: an answer that ends normally gets no continue prompt; hits that are not in a row never end it.
 * (Mutant run by hand: with loop.ts never treating an answer as cut, all but the last control fail.)
 */
import { describe, expect, it } from 'vitest';
import { CODE_PROFILE, createRuntime, type ModelEvent, type ModelRequest } from '../index.ts';
import { done, fakePorts, scriptedModel, type ScriptedReply } from '../testing/index.ts';
import { createPreviewToolSet, type PreviewAccess } from '../tools/previews/index.ts';
import { CONTINUE_PROMPT, MAX_OUTPUT_LIMIT_CONTINUES } from './output-limit.ts';

const cutAt = (outputTokens: number): ModelEvent => ({
  type: 'done',
  stopReason: 'max_tokens',
  modelId: 'scripted',
  tier: null,
  usage: { inputTokens: 0, outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0 },
  hops: [],
});

async function run(replies: readonly ScriptedReply[]) {
  const ran = { published: 0, listed: 0 };
  const access: PreviewAccess = {
    openPreview: () => Promise.reject(new Error('not used')),
    publishBuild: () => {
      ran.published += 1;
      return Promise.reject(new Error('a cut call must never run'));
    },
    listBuilds: () => {
      ran.listed += 1;
      return Promise.resolve({ ok: true, value: [] });
    },
  };
  const model = scriptedModel(replies);
  const runtime = createRuntime(
    fakePorts({ model }),
    { ...CODE_PROFILE, toolFolders: [], maxStepsPerTurn: 12 },
    { jsonSchemaOf: () => ({ type: 'object' }), extraToolSets: [createPreviewToolSet(access)] },
  );
  const session = await runtime.createSession({
    projectId: 'p1',
    title: 'limit',
    mode: 'bypass',
    ceiling: { max: 'bypass', reason: 'keys' },
  });
  const turn = await runtime.runTurn(
    session.id,
    'Write the big file.',
    { emit: () => undefined, askPerson: () => Promise.resolve('allow_once') },
    new AbortController().signal,
  );
  return { turn, ran, requests: model.requests };
}

const textOf = (request: ModelRequest | undefined, at: number): string => {
  const message = request?.messages.at(at);
  return (message?.content ?? []).map((part) => (part.type === 'text' ? part.text : '')).join('');
};

const toolResultOf = (request: ModelRequest | undefined, id: string) =>
  request?.messages
    .flatMap((message) => message.content)
    .find((part) => part.type === 'tool_result' && part.toolUseId === id);

describe('a plain-text answer cut at the output limit', () => {
  it('is sent back and continued, and the turn ends done', async () => {
    const { turn, requests } = await run([
      [{ type: 'text.delta', text: 'The plan is to wri' }, cutAt(8192)],
      [{ type: 'text.delta', text: 'te it in parts.' }, done('end_turn')],
    ]);
    expect(turn.status).toBe('done');
    expect(requests).toHaveLength(2);
    expect(requests[1]?.messages.at(-2)?.role).toBe('assistant');
    expect(textOf(requests[1], -2)).toBe('The plan is to wri');
    expect(textOf(requests[1], -1)).toBe(CONTINUE_PROMPT);
  });
});

describe('an answer cut inside a tool call', () => {
  it('never runs the cut call, runs the whole one, and tells the model to split the change', async () => {
    const { turn, ran, requests } = await run([
      [
        { type: 'tool_use', id: 'whole', name: 'list_builds', input: {} },
        { type: 'tool_use', id: 'cut', name: 'publish_build', input: { _unparsed: '{"dir":"di' } },
        cutAt(8192),
      ],
      [done('end_turn')],
    ]);
    expect(turn.status).toBe('done');
    expect(ran).toEqual({ published: 0, listed: 1 });
    const cut = toolResultOf(requests[1], 'cut');
    expect(cut?.type === 'tool_result' && cut.isError).toBe(true);
    expect(cut?.type === 'tool_result' ? cut.content : '').toContain('cut off at your output limit (8192 tokens)');
    expect(cut?.type === 'tool_result' ? cut.content : '').toContain('NOT run');
    const whole = toolResultOf(requests[1], 'whole');
    expect(whole?.type === 'tool_result' && !whole.isError).toBe(true);
    // The cut call is sent back without its partial arguments (they would sit in every later call's history).
    const sentCall = requests[1]?.messages
      .flatMap((message) => message.content)
      .find((part) => part.type === 'tool_use' && part.id === 'cut');
    expect(sentCall?.type === 'tool_use' ? JSON.stringify(sentCall.input) : '').not.toContain('_unparsed');
  });

  it('answers a call only seen as a draft (the adapter dropped it) the same way', async () => {
    const { turn, ran, requests } = await run([
      [
        { type: 'tool_use.delta', index: 0, id: 'draft', name: 'publish_build', input: '{"dir":"dist","na' },
        cutAt(8192),
      ],
      [done('end_turn')],
    ]);
    expect(turn.status).toBe('done');
    expect(ran.published).toBe(0);
    const cut = toolResultOf(requests[1], 'draft');
    expect(cut?.type === 'tool_result' && cut.isError).toBe(true);
  });
});

describe('a model that keeps hitting its limit', () => {
  it('ends the turn interrupted after the last continuation, saying what to do', async () => {
    const hit: ScriptedReply = [{ type: 'text.delta', text: 'more…' }, cutAt(8192)];
    const { turn, requests } = await run(Array.from({ length: MAX_OUTPUT_LIMIT_CONTINUES + 1 }, () => hit));
    expect(requests).toHaveLength(MAX_OUTPUT_LIMIT_CONTINUES + 1);
    expect(turn.status).toBe('interrupted');
    expect(turn.error).toBe(
      'The model kept hitting its output limit (8192 tokens). Try a model with a larger output limit, or ask it to ' +
        'work in smaller steps.',
    );
  });

  it('negative control: hits that are not in a row never end the turn', async () => {
    const hit: ScriptedReply = [{ type: 'text.delta', text: 'part' }, cutAt(100)];
    const tool: ScriptedReply = [{ type: 'tool_use', id: 'l', name: 'list_builds', input: {} }, done('tool_use')];
    const { turn, requests } = await run([hit, hit, hit, tool, hit, hit, [done('end_turn')]]);
    expect(turn.status).toBe('done');
    expect(requests).toHaveLength(7);
  });

  it('negative control: an answer that ends normally is not continued', async () => {
    const { turn, requests } = await run([[{ type: 'text.delta', text: 'All done.' }, done('end_turn')]]);
    expect(turn.status).toBe('done');
    expect(requests).toHaveLength(1);
  });
});
